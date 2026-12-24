<?php

namespace CodeNyra\PrecognitionPlus\Support;

use ArrayIterator;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Http\Request;
use ReflectionClass;
use Symfony\Component\HttpFoundation\InputBag;
use Symfony\Component\HttpFoundation\ParameterBag;

/**
 * Stands in for a form's JSON input while its rules are built, and notes whether the form reads or
 * changes it. Before PHP 8.4, reads through $this->request, like with post() or get(), go past it.
 *
 * @internal
 */
final class WatchedInput extends ParameterBag
{
    public bool $read = false;

    public bool $changed = false;

    /**
     * Runs the callback with the input of the form and of request() watched. Both get their own
     * input back after, so what the callback changes is gone. Only JSON is watched, which is all
     * the browser package sends when it asks for rules.
     */
    public static function during(FormRequest $form, Closure $callback): self
    {
        $requests = $form->isJson() ? [$form, app('request')] : [];
        $inputs = array_map(fn (Request $request) => [$request->json(), $request->request], $requests);
        $watched = new self($inputs === [] ? [] : $inputs[0][0]->all());

        try {
            foreach ($requests as $request) {
                $request->setJson($watched);
                $request->request = $watched->noting($request->request);
            }

            $callback();
        } finally {
            foreach ($requests as $i => $request) {
                $request->setJson($inputs[$i][0]);
                $request->request = $inputs[$i][1];
            }
        }

        return $watched;
    }

    /**
     * $this->request can only hold an InputBag, which no class can extend. From PHP 8.4 a lazy one
     * can take its place, which turns into the real one the first time something uses it.
     */
    private function noting(InputBag $bag): InputBag
    {
        if (PHP_VERSION_ID < 80400) {
            return $bag;
        }

        return (new ReflectionClass($bag))->newLazyProxy(function () use ($bag) {
            $this->read = true;

            return $bag;
        });
    }

    public function all(?string $key = null): array
    {
        $this->read = true;

        return parent::all($key);
    }

    public function keys(): array
    {
        $this->read = true;

        return parent::keys();
    }

    public function get(string $key, mixed $default = null): mixed
    {
        $this->read = true;

        return parent::get($key, $default);
    }

    public function has(string $key): bool
    {
        $this->read = true;

        return parent::has($key);
    }

    public function getIterator(): ArrayIterator
    {
        $this->read = true;

        return parent::getIterator();
    }

    public function count(): int
    {
        $this->read = true;

        return parent::count();
    }

    public function replace(array $parameters = []): void
    {
        $this->changed = true;

        parent::replace($parameters);
    }

    public function add(array $parameters = []): void
    {
        $this->changed = true;

        parent::add($parameters);
    }

    public function set(string $key, mixed $value): void
    {
        $this->changed = true;

        parent::set($key, $value);
    }

    public function remove(string $key): void
    {
        $this->changed = true;

        parent::remove($key);
    }
}

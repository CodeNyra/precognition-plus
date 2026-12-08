<?php

// Reads groups of rules and values as JSON. For each group it prints the schema Precognition Plus
// sends for a field with those rules, and whether Laravel's validator passes each value, after the
// TrimStrings and ConvertEmptyStringsToNull the browser applies too. parity.test.ts runs it.

use CodeNyra\PrecognitionPlus\Schema\SchemaBuilder;
use Illuminate\Foundation\Http\Middleware\ConvertEmptyStringsToNull;
use Illuminate\Foundation\Http\Middleware\TrimStrings;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Validator;
use Orchestra\Testbench\Foundation\Application;

// Notices, like deprecations in the lowest dependencies, would otherwise end up in the JSON.
ini_set('display_errors', 'stderr');

require __DIR__.'/../../../vendor/autoload.php';

$app = Application::create();
Date::setTestNow('2026-12-02 12:00:00');
$builder = new SchemaBuilder($app['translator']);

$received = function (mixed $value): array {
    $request = Request::create('/', 'POST', server: ['CONTENT_TYPE' => 'application/json'], content: json_encode(['value' => $value]));
    (new TrimStrings)->handle($request, fn () => null);
    (new ConvertEmptyStringsToNull)->handle($request, fn () => null);

    return $request->all();
};

$groups = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);

echo json_encode([
    'pcre' => PCRE_VERSION,
    'laravel' => $app->version(),
    'groups' => array_map(fn (array $group) => [
        'schema' => $builder->build(['value' => $group['rules']]),
        'passes' => array_map(fn (mixed $value) => Validator::make($received($value), ['value' => $group['rules']])->passes(), $group['values']),
    ], $groups),
], JSON_THROW_ON_ERROR);

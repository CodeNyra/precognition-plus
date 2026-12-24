<?php

namespace CodeNyra\PrecognitionPlus\Tests\Fixtures;

use Illuminate\Foundation\Http\FormRequest;

/** Reads its input, or something that isn't input, the way $read says. */
class ReadsInputRequest extends FormRequest
{
    public static string $read = 'property';

    public function rules(): array
    {
        $business = match (self::$read) {
            'property' => $this->type === 'business',
            'input' => $this->input('type') === 'business',
            'helper' => request('type') === 'business',
            'json' => $this->json()->get('type') === 'business',
            'post' => $this->post('type') === 'business',
            'get' => $this->get('type') === 'business',
            'bag' => $this->request->get('type') === 'business',
            'helper bag' => request()->post('type') === 'business',
            'method' => $this->isMethod('post') && $this->query('type') === null,
            'route' => $this->route('company') === '7' && $this->user() === null,
            'messages' => true,
        };

        return ['type' => 'required', 'vat' => 'max:'.($business ? 20 : 5)];
    }

    public function messages(): array
    {
        return self::$read === 'messages' ? ['vat.max' => "Too long for a {$this->type}."] : [];
    }
}

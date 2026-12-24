<?php

namespace CodeNyra\PrecognitionPlus\Tests\Fixtures;

use Illuminate\Foundation\Http\FormRequest;

class SecretsRequest extends FormRequest
{
    public function rules(): array
    {
        return [
            'name' => 'required',
            'api_token' => 'required|min:8',
            'password' => 'required|min:8',
            'pin' => 'required|confirmed',
            'address' => 'required',
            'address.city' => 'required|max:20',
        ];
    }
}

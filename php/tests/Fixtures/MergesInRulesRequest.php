<?php

namespace CodeNyra\PrecognitionPlus\Tests\Fixtures;

use Illuminate\Foundation\Http\FormRequest;

class MergesInRulesRequest extends FormRequest
{
    public function rules(): array
    {
        $this->merge(['phone' => preg_replace('/\D/', '', (string) $this->input('phone'))]);

        return ['phone' => 'required|max:10'];
    }
}

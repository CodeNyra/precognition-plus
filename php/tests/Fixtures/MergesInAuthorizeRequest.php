<?php

namespace CodeNyra\PrecognitionPlus\Tests\Fixtures;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Str;

class MergesInAuthorizeRequest extends FormRequest
{
    public function authorize(): bool
    {
        $this->merge(['slug' => Str::slug($this->input('title'))]);

        return true;
    }

    public function rules(): array
    {
        return ['title' => 'required', 'slug' => 'required|max:20'];
    }
}

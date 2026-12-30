# License notice

Meowcal Sub

Copyright (C) 2026 PeterShanxin

Meowcal Sub community source is licensed under the **GNU Affero General Public
License version 3 only** (`AGPL-3.0-only`). The unmodified license text is in
[LICENSE](LICENSE).

For this Project, "version 3" means version 3 only. The sample "How to Apply
These Terms to Your New Programs" text included at the end of the GNU license
is guidance from the Free Software Foundation and is not Meowcal Sub's
operative license notice; its sample "or any later version" wording does not
apply to Meowcal Sub.

Community use, including commercial use under AGPL-3.0, does not require
payment. Separate commercial licenses may be offered to organizations that
require terms outside AGPL-3.0.

## Separately downloaded translation model

HY-MT1.5 is subject to the [Tencent HY Community License Agreement](licenses/tencent-hy/License.txt)
and its Acceptable Use Policy, not the application's AGPL license. See the
[required attribution](licenses/tencent-hy/Notice.txt). The agreement excludes
the European Union, United Kingdom, and South Korea, including use of outputs
there, and restricts use of the model or its outputs to improve other AI models
except Tencent HY or its derivatives (sections 5(a) and 5(b)).

Meowcal Sub is provided by Shanxin Li ([shanxinpeter@gmail.com](mailto:shanxinpeter@gmail.com)),
an individual. Tencent is not affiliated
with, associated with, sponsoring, or endorsing Meowcal Sub.

License source: the model's upstream
[GGUF revision 265b2e615a7dc9b06c435dc878829ad99a512ba2](https://huggingface.co/tencent/HY-MT1.5-1.8B-GGUF/blob/265b2e615a7dc9b06c435dc878829ad99a512ba2/License.txt).

## Base inference runtime

The pinned llama.cpp b10155 runtime is licensed under the
[MIT License](licenses/llama.cpp/LICENSE). Its unmodified license text comes from
the [upstream b10155 release](https://github.com/ggml-org/llama.cpp/blob/b10155/LICENSE).
Unreleased Core packages include the matching Windows architecture’s archive and
carry the MIT terms in the Core package license.

In that archive, LLVM's OpenMP runtime 20.1.8 replaces Microsoft's build of the
same library. It is licensed under the
[Apache License 2.0 with LLVM Exceptions](licenses/llvm-openmp/LICENSE.TXT). Its
unmodified license text comes from the
[upstream 20.1.8 release](https://github.com/llvm/llvm-project/blob/llvmorg-20.1.8/openmp/LICENSE.TXT)
and also travels in the Core package license.

## Word lists for the name table

`src-tauri/data/names/zh-common.txt` and `zh-place.txt` are derived from the
[jieba](https://github.com/fxsjy/jieba) dictionary, licensed under the
[MIT License](licenses/jieba/LICENSE). `src-tauri/data/names/en-common.txt` is
derived from [SCOWL](http://wordlist.aspell.net/) 2020.12.07, size 35, under the
[SCOWL copyright terms](licenses/scowl/Copyright).

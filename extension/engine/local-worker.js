const VENDOR = new URL("../vendor/bergamot/", self.location.href);

// Decoder settings of the upstream Bergamot worker, except `ssplit-mode`: the built-in splitter breaks
// after "Mr." and ignores Korean, so local-translator.js sends single sentences.
const MODEL_CONFIG = `
beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 128
max-length-factor: 2.0
ssplit-mode: sentence
`;

// The glue script imports these from a separate "wasm_gemm" module. Firefox can supply a native one;
// the binary exports a WASM implementation of each under the fallback name.
const GEMM_FALLBACKS = {
  int8_prepare_a: "int8PrepareAFallback",
  int8_prepare_b: "int8PrepareBFallback",
  int8_prepare_b_from_transposed: "int8PrepareBFromTransposedFallback",
  int8_prepare_b_from_quantized_transposed: "int8PrepareBFromQuantizedTransposedFallback",
  int8_prepare_bias: "int8PrepareBiasFallback",
  int8_multiply_and_add_bias: "int8MultiplyAndAddBiasFallback",
  int8_select_columns_of_b: "int8SelectColumnsOfBFallback",
};

let bergamot;
let service;
let models = [];

function loadRuntime() {
  return new Promise((resolve, reject) => {
    self.Module = {
      instantiateWasm(imports, accept) {
        let exports;
        const gemm = Object.fromEntries(
          Object.entries(GEMM_FALLBACKS).map(([name, fallback]) => [
            name,
            (...args) => exports[fallback](...args),
          ]),
        );
        WebAssembly.instantiateStreaming(
          fetch(new URL("bergamot-translator-worker.wasm", VENDOR)),
          {
            ...imports,
            wasm_gemm: gemm,
          },
        )
          .then(({ instance }) => {
            exports = instance.exports;
            accept(instance);
          })
          .catch(reject);
        return {};
      },
      onRuntimeInitialized: () => resolve(self.Module),
      onAbort: (reason) => reject(new Error(String(reason))),
    };
    importScripts(new URL("bergamot-translator-worker.js", VENDOR));
  });
}

function toMemory(buffer, alignment) {
  const memory = new bergamot.AlignedMemory(buffer.byteLength, alignment);
  memory.getByteArrayView().set(new Int8Array(buffer));
  return memory;
}

function createModel([weights, shortlist, ...vocabularies]) {
  const vocabularyList = new bergamot.AlignedMemoryList();
  for (const vocabulary of vocabularies) vocabularyList.push_back(toMemory(vocabulary, 64));
  return new bergamot.TranslationModel(
    MODEL_CONFIG,
    toMemory(weights, 256),
    toMemory(shortlist, 64),
    vocabularyList,
    null,
  );
}

function translate(texts) {
  const input = new bergamot.VectorString();
  const options = new bergamot.VectorResponseOptions();
  for (const text of texts) {
    input.push_back(text);
    options.push_back({ alignment: false, html: false, qualityScores: false });
  }
  const responses =
    models.length > 1
      ? service.translateViaPivoting(...models, input, options)
      : service.translate(...models, input, options);
  const translations = texts.map((_, index) => responses.get(index).getTranslatedText());
  for (const handle of [input, options, responses]) handle.delete();
  return translations;
}

async function load(buffers) {
  bergamot = await loadRuntime();
  service = new bergamot.BlockingService({ cacheSize: 0 });
  models = buffers.map(createModel);
}

self.addEventListener("message", async ({ data: { id, buffers, texts } }) => {
  try {
    const result = buffers ? await load(buffers) : translate(texts);
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: String(error) });
  }
});

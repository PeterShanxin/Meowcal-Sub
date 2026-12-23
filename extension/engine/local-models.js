const DATABASE =
  "https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/models";

/**
 * Mozilla Firefox Translations models. `bytes` and `sha256` describe the gzip file as downloaded.
 * File order is the load order: model, shortlist, then source and target vocabulary.
 */
const MODELS = {
  "ja-en": {
    directory: "ja-en/cjk_icu_base_U4VUAW3STh-bF0Sr-dX69g/exported",
    files: [
      {
        name: "model.jaen.intgemm.alphas.bin.gz",
        bytes: 43084737,
        sha256: "483c9ad18e85fd0a8ccb15b305daf7929ee939abd606fdb55a4cacfa89a5be1f",
      },
      {
        name: "lex.50.50.jaen.s2t.bin.gz",
        bytes: 4819431,
        sha256: "266617374a94add490a115f0594c0df18bbb696c94a056b396ddc53e5393dc7b",
      },
      {
        name: "vocab.jaen.spm.gz",
        bytes: 746616,
        sha256: "339c8df4205f81e6a192ef2f7d1bbea928c183a2b07878723df895cf23daedac",
      },
    ],
  },
  "ko-en": {
    directory: "ko-en/cjk_icu_base_BnKgBdd0Rzq87oUYN3L9-A/exported",
    files: [
      {
        name: "model.koen.intgemm.alphas.bin.gz",
        bytes: 43140465,
        sha256: "ef93436a9acfcb21945379a08ca876b1a3bfa90d03d1040c28b3b03bf701a5bd",
      },
      {
        name: "lex.50.50.koen.s2t.bin.gz",
        bytes: 4380580,
        sha256: "18b4ecaf51d3aaaf96468d3132f27b4fd93e14b61ea2dc1450142533855ae0e8",
      },
      {
        name: "vocab.koen.spm.gz",
        bytes: 706864,
        sha256: "8b2222617bf1dff2f129dbd5f609e8576c3a57f6ea952111dfb2a6f2da848dd6",
      },
    ],
  },
  "zh-en": {
    directory: "zh-en/cjk_icu_base_LQeOIbF7Sbq3XA8lsRPotw/exported",
    files: [
      {
        name: "model.zhen.intgemm.alphas.bin.gz",
        bytes: 44369188,
        sha256: "820f50dc36b1e25c97208fff0470bae7fda62bd6f371c4c4bf94947a9de58497",
      },
      {
        name: "lex.50.50.zhen.s2t.bin.gz",
        bytes: 4824122,
        sha256: "b1bef5f75f5068877afdb2db0eeb670129165976bfa2af4889928f59c264b7b9",
      },
      {
        name: "vocab.zhen.spm.gz",
        bytes: 738862,
        sha256: "fd0cc08ddcbe480e3be06e6a86cb8aaf75f946263a5d9fc7d2773a197990cfb2",
      },
    ],
  },
  "en-ja": {
    directory: "en-ja/llmaat_finetune10M_qe8_f2_ApiGGQIwTKuF9i_k3n9Q2Q/exported",
    files: [
      {
        name: "model.enja.intgemm.alphas.bin.gz",
        bytes: 33052218,
        sha256: "99fc8fc120189930beadacb2eef4b049d0794ac6132d1266340e457c95730368",
      },
      {
        name: "lex.50.50.enja.s2t.bin.gz",
        bytes: 2341409,
        sha256: "7966382f7a9ba15993c67721526921d8901caa0f8add56eff04e4bb327d57c11",
      },
      {
        name: "srcvocab.enja.spm.gz",
        bytes: 404352,
        sha256: "12d8ffc83fc0bb61494d95701f6a298bbad5c999a043d4a48a1c1bd61e092167",
      },
      {
        name: "trgvocab.enja.spm.gz",
        bytes: 431278,
        sha256: "be7fec234b5fc94616276ee6cca69f3a8cbfa6762fdf278dfc6b11eaf669cc48",
      },
    ],
  },
  "en-ko": {
    directory: "en-ko/cjk_hplt2_Fzrv_XPwTs6KVNkktUeuOA/exported",
    files: [
      {
        name: "model.enko.intgemm.alphas.bin.gz",
        bytes: 45488445,
        sha256: "582f6dfeb263b3131f59e76155ce625d7147ae7961c271e2df7512a205268318",
      },
      {
        name: "lex.50.50.enko.s2t.bin.gz",
        bytes: 3697379,
        sha256: "edba23122463a94c4c6038ac6ac78ec3ae3655d73c717bc14a92b7a3a285cbe6",
      },
      {
        name: "vocab.enko.spm.gz",
        bytes: 706904,
        sha256: "898aaf7e3cb7a2c93f8cb7905f878b87624b1a00ab183f4338e5aa2ff793f203",
      },
    ],
  },
  "en-zh": {
    directory: "en-zh/llmaat_finetune10M_qe8_f2_ByQcSxGXQRqGi-UTxYE43g/exported",
    files: [
      {
        name: "model.enzh.intgemm.alphas.bin.gz",
        bytes: 33375922,
        sha256: "7f255403b3bb2502f08ac4d5ca397a8a5a13f899d2f2e987a4934e089d241d16",
      },
      {
        name: "lex.50.50.enzh.s2t.bin.gz",
        bytes: 2536039,
        sha256: "806f75821c0b838f4a8f4afe5bab3db8289cb7e5187753ba04c3bceadd75687a",
      },
      {
        name: "srcvocab.enzh.spm.gz",
        bytes: 407784,
        sha256: "7846e3c236388390f4e5d321f8413d67f34c1bab5f066165eeb673bfd07607cc",
      },
      {
        name: "trgvocab.enzh.spm.gz",
        bytes: 425748,
        sha256: "4d641ce165b1f8478ee2ffb5149d2d46fab3779dc8fa1e9b97f9af1d2206c091",
      },
    ],
  },
};

/** Returns the model ids that translate `source` to `target`, or null when no route exists. */
export function planLocal(source, target) {
  if (source === target) return null;
  const direct = `${source}-${target}`;
  if (Object.hasOwn(MODELS, direct)) return [direct];
  const pivot = [`${source}-en`, `en-${target}`];
  return pivot.every((id) => Object.hasOwn(MODELS, id)) ? pivot : null;
}

export function modelFiles(id) {
  const { directory, files } = MODELS[id];
  return files.map((file) => ({ ...file, url: `${DATABASE}/${directory}/${file.name}` }));
}

export function downloadBytes(plan) {
  return plan.flatMap(modelFiles).reduce((total, file) => total + file.bytes, 0);
}

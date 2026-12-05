// Compare Qualcomm's signed plugin across devices with identical pre-tokenized inputs.
#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include "geniex.h"

static bool emit_piece(const char *piece, void *) {
    std::cout << "piece ";
    for (const unsigned char *p = reinterpret_cast<const unsigned char *>(piece); *p; ++p) {
        std::printf("%02x", *p);
    }
    std::cout << std::endl;
    return true;
}

int main(int argc, char **argv) {
    if (argc != 3) return 2;
    if (geniex_init() != 0) return 3;
    geniex_LlmCreateInput model{};
    model.plugin_id = "llama_cpp";
    model.model_path = argv[1];
    model.device_id = argv[2];
    model.config.n_ctx = 2048;
    model.config.n_batch = model.config.n_ubatch = 512;
    model.config.n_threads = model.config.n_threads_batch = 8;
    model.config.n_gpu_layers = std::string(argv[2]) == "CPU" ? 0 : -1;
    model.config.power_mode = GENIEX_POWER_MODE_BURST;
    geniex_LLM *handle = nullptr;
    if (geniex_llm_create(&model, &handle) != 0) return 4;
    std::cout << "ready" << std::endl;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream request(line);
        std::vector<int32_t> tokens;
        int32_t id;
        while (request >> id) tokens.push_back(id);
        if (tokens.empty() || tokens.size() > 512 || geniex_llm_reset(handle) != 0) return 5;
        geniex_SamplerConfig sampler{};
        sampler.set_fields = GENIEX_SAMPLER_FIELD_TEMPERATURE | GENIEX_SAMPLER_FIELD_SEED;
        sampler.repetition_penalty = 1.0f;
        geniex_GenerationConfig config{};
        config.max_tokens = 48;
        config.sampler_config = &sampler;
        geniex_LlmGenerateInput input{};
        input.input_ids = tokens.data();
        input.input_ids_count = static_cast<int32_t>(tokens.size());
        input.config = &config;
        input.on_token = emit_piece;
        geniex_LlmGenerateOutput output{};
        if (geniex_llm_generate(handle, &input, &output) != 0) return 6;
        geniex_free(output.full_text);
        std::cout << "done" << std::endl;
    }
    geniex_llm_destroy(handle);
    geniex_deinit();
}

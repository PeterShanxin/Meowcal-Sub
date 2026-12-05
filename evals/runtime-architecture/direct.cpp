// One loaded model and one context. Each input line is a bounded, tokenized cue.
#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include "llama.h"


int main(int argc, char **argv) {
    if (argc != 4) return 2;
    ggml_backend_load_all_from_path(argv[1]);
    llama_backend_init();
    auto model_params = llama_model_default_params();
    model_params.n_gpu_layers = std::stoi(argv[3]);
    auto *model = llama_model_load_from_file(argv[2], model_params);
    if (!model) return 3;
    auto options = llama_context_default_params();
    options.n_ctx = 2048;
    options.n_batch = 512;
    options.n_ubatch = 512;
    options.n_threads = options.n_threads_batch = 8;
    options.offload_kqv = false; // Shipped b10155 Adreno policy.
    auto *ctx = llama_init_from_model(model, options);
    if (!ctx) return 4;
    const auto *vocab = llama_model_get_vocab(model);
    auto *sampler = llama_sampler_init_greedy();
    std::cout << "ready" << std::endl;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream request(line);
        std::vector<llama_token> prompt;
        llama_token id;
        while (request >> id) prompt.push_back(id);
        if (prompt.empty() || prompt.size() > 512) return 5;
        llama_memory_clear(llama_get_memory(ctx), false);
        auto batch = llama_batch_get_one(prompt.data(), static_cast<int32_t>(prompt.size()));
        if (llama_decode(ctx, batch) != 0) return 6;
        for (int i = 0; i < 48; ++i) {
            id = llama_sampler_sample(sampler, ctx, -1);
            if (llama_vocab_is_eog(vocab, id)) break;
            std::cout << id << std::endl;
            batch = llama_batch_get_one(&id, 1);
            if (llama_decode(ctx, batch) != 0) return 7;
        }
        std::cout << "done" << std::endl;
    }
    llama_sampler_free(sampler);
    llama_free(ctx);
    llama_model_free(model);
    llama_backend_free();
}

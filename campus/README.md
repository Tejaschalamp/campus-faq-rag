# Campus FAQ | Can a better search result still produce a wrong answer?

A small retrieval-augmented generation (RAG) experiment on eight fictional campus policies. Compare a model that writes its own answers with a stricter version that must quote a retrieved sentence. Try a question about library loans, shuttle hours or laundry. The lab uses only synthetic data.

## Where to start

Use Node.js 24 from the repository root. The offline path requires no database, API key or npm install.

```sh
node campus/ask.mjs offline "How many days can I keep a borrowed computer?"
node campus/evaluate.mjs offline
node --test campus/check.mjs
```

Look at the first query. Library renewals rank above laptop loans because both contain words from the question. Widening the search gives the model access to the correct policy. It can still pick the wrong one.

## Run it with a local LLM

Start [Ollama](https://ollama.com/) and pull a small model. Model downloads take disk space. Everything after the download runs locally.

```sh
ollama pull qwen2.5:1.5b
node campus/ask.mjs ollama "When does the last weekday shuttle leave?" --checked
node campus/evaluate.mjs ollama
node campus/evaluate.mjs ollama --checked --json
```

The two evaluations make 32 requests each. Set CAMPUS_MODEL to use another installed model. Node may print a module-type warning when importing the original TypeScript prompt builder. No compilation is needed for this path.

### Reproduce the included run

The [baseline](baseline.json) and [checked](checked.json) results used [Qwen2.5 0.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/blob/main/qwen2.5-0.5b-instruct-q4_k_m.gguf) with [llama.cpp build 13712](https://github.com/ggml-org/llama.cpp/releases/tag/b13712) on CPU, temperature 0 and a 96-token answer cap. Model weights and binaries are separate downloads. Start the server in one terminal with the model file in your current directory.

```sh
llama-server -m qwen2.5-0.5b-instruct-q4_k_m.gguf --alias campus --host 127.0.0.1 --port 8080 -t 5 -c 2048 -np 1
```

From the project root in another terminal, run these commands. Each JSON output contains the source ranking, generated response and scoring flags for every case. Timings vary across machines.

```sh
node campus/evaluate.mjs llama --json > my-baseline.json
node campus/evaluate.mjs llama --checked --json > my-checked.json
```

## What the experiment shows

The [question set](cases.json) contains 10 direct questions, 4 paraphrases and 2 questions that the policies cannot answer. The paraphrases were added after examining the first retrieval run. This is a small diagnostic dataset, with no independent test split.

| Answer mode | Passages | Right document retrieved | Expected phrase present | Expected source cited | Exact refusal on missing facts |
| --- | ---: | ---: | ---: | ---: | ---: |
| Free answer | 1 | 11/14 | 9/14 | 0/14 | 0/2 |
| Free answer | 3 | 13/14 | 9/14 | 0/14 | 0/2 |
| Checked quotation | 1 | 11/14 | 2/14 | 2/14 | 2/2 |
| Checked quotation | 3 | 13/14 | 5/14 | 6/14 | 2/2 |

**The trade-off.** With three passages, the free answer invented a 50-cent overdue fine. Checked mode declined to answer both missing facts, but it also rejected useful paraphrases. The answer to the study-room booking question quoted the time limit from the right source without saying where to book. A correct source does not guarantee a correct answer.

- **Retrieval** uses BM25 on document titles and contents. It counts a hit when the expected document appears in the first k results.
- **Free answer** reuses the upstream system prompt and asks the model for a short answer with a bracketed citation.
- **Checked quotation** changes the prompt and adds a validation step. It accepts a complete sentence found exactly once in the retrieved material after normalizing case, spacing and quotation marks. Code supplies the source title. Otherwise it returns a fixed refusal. The experiment changes both prompt and validation, so it cannot isolate either effect.
- **Expected phrase** checks aliases in the response. A phrase alone can give false positives. **Citation** checks that the expected title appears in brackets and every cited title was retrieved. Neither metric measures full factual correctness.
- **Refusal** uses a strict phrase check. A sensible response with different wording can fail this check. Read the two missing-fact rows before interpreting this score.

## Optional NestJS and pgvector comparison

Follow the [starter setup](../README.md) for the original NestJS API on port 3000. Use a fresh local database. The command below uploads eight fictional documents under a new test tenant, requests 32 answers, then tries to delete only those test records. A hosted provider may charge for embeddings or completions. Run it only once the provider is configured. The supplied results use local BM25, not this optional path.

```sh
node campus/evaluate.mjs api --json > api-run.json
```

## Ownership and next steps

The upstream [RAG Postgres Starter](https://github.com/duvan096/rag-postgres-starter/tree/3911b326c5af88df965fbf7cbe41f5fe9db07aa3) is by Marlon Duvan Morales Arboleda, under the [MIT license](../LICENSE). Its NestJS API, pgvector retrieval, provider adapter, UI, prompt and tests are unchanged. The AI-assisted adaptation lives in this campus directory and adds the synthetic corpus, BM25 baseline, local LLM client, evidence checks, evaluation runner, tests and recorded outputs.

To make a personal contribution, write five new questions before looking at results, keep them separate, then test one change. For instance, map “bus” to “shuttle” during retrieval and measure whether unrelated questions lose their best source. Record failures as well as improvements.

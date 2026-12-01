# Marketplace screenshots

Regenerates the images in `media/marketplace` from a scripted demo (fictitious names, demo certificate).

```bash
npm run build
npx esbuild dev/shots/make-demo.ts --bundle --platform=node --outfile=dev/shots/out/make-demo.js
node dev/shots/out/make-demo.js                      # writes dev/shots/data
python3 -m http.server 8765 --bind 127.0.0.1 &       # serves the repo
node dev/shots/capture.mjs                           # all scenes, or name some: hero sign gif
```

- `shot.html` frames the webview in a VS Code-like window (`?data=demo|signed&theme=dark|light`).
- `samples/llama.pdf`: *LLaMA: Open and Efficient Foundation Language Models*, Touvron et al., 2023,
  [arXiv:2302.13971](https://arxiv.org/abs/2302.13971), licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Unmodified; annotations are added only in
  the screenshots.
- `samples/review.html` / `review.pdf`: the sample review page; `alex-signature.png`: demo signature.
- `certs/alex-morgan.pfx` (password `demo`): self-signed demo certificate, for screenshots only.

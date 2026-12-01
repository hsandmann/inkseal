# Lançamento do Inkseal

Roteiro para publicar o Inkseal no Visual Studio Marketplace (Microsoft) e no Open VSX (Eclipse
Foundation) e divulgar o lançamento. O Inkseal é a extensão do VS Code para arquivos em formato de
documento portátil (PDF, *Portable Document Format*): visualiza, anota, organiza páginas e assina no
padrão de assinatura avançada de PDF (PAdES, *PDF Advanced Electronic Signatures*), inclusive com
certificados da Infraestrutura de Chaves Públicas Brasileira (ICP-Brasil).

## 1. Página nas lojas

As duas lojas montam a página a partir do pacote `.vsix`. O nome, a descrição, as categorias e as
palavras-chave vêm do `package.json` (com traduções em `package.nls.*.json`). A página em si é o
`README.md` e o `vsce` troca os caminhos relativos das imagens por links do GitHub ao empacotar. Por
isso, **as imagens precisam estar no GitHub antes de publicar**.

- **Nome:** Inkseal — PDF Viewer, Editor & Signer (em português: Inkseal — Visualizador, Editor e
  Assinador de PDF)
- **Descrição curta:** View, annotate, review and sign PDFs without leaving VS Code: highlights, comment
  threads, drawing, find, page thumbnails, merge by drag and drop, handwritten and certificate signatures
  (PAdES, ICP-Brasil). Saved as standard PDF.
- **Categorias:** Visualization, Education, Other
- **Banner:** azul-marinho `#1B2C5A`, tema escuro (combina com o ícone)

| Imagem | Onde entra |
|---|---|
| `media/marketplace/demo.gif` | topo da página: selecionar, destacar e comentar |
| `media/marketplace/review.png` | comentários com respostas e status |
| `media/marketplace/selection-toolbar.png` | barra flutuante |
| `media/marketplace/touchbar.png` | Touch Bar |
| `media/marketplace/pages.png` | miniaturas e merge |
| `media/marketplace/find.png` | busca |
| `media/marketplace/sign.png` e `signatures.png` | assinatura digital |
| `media/marketplace/info-light.png` | propriedades, no tema claro |
| `media/marketplace/social.png` | capa do repositório e dos posts (1280 × 640) |

As capturas são geradas por `dev/shots/capture.mjs` e podem ser refeitas a cada versão. O documento de
exemplo é o artigo do LLaMA, publicado sob a licença Creative Commons Atribuição (CC BY 4.0, *Creative
Commons Attribution*) e creditado no README. Os nomes são fictícios.

## 2. Publicar

Estes passos envolvem contas, termos de uso e tokens, então ficam com você.

### Visual Studio Marketplace

1. Com sua conta Microsoft, crie uma organização em [dev.azure.com](https://dev.azure.com) e gere um
   token de acesso pessoal (PAT, *Personal Access Token*) com *Organization: All accessible
   organizations* e escopo *Marketplace › Manage*.
2. Em [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage), crie o
   publisher com o ID `hsandmann`, igual ao campo `publisher` do `package.json`.
3. No repositório, rode `npx vsce login hsandmann` (cole o token) e depois `npx vsce publish`. Outra opção
   é enviar o arquivo `inkseal-0.1.0.vsix` pela página de gerenciamento.

### Open VSX

1. Entre em [open-vsx.org](https://open-vsx.org) com a conta do GitHub. No perfil, vincule uma conta da
   Eclipse Foundation e assine o *Publisher Agreement*.
2. Gere um token em *Settings › Access Tokens*.
3. Rode `npx ovsx create-namespace hsandmann -p <token>` e depois
   `npx ovsx publish inkseal-0.1.0.vsix -p <token>`.
4. Peça a verificação do namespace abrindo uma issue em
   [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org/issues). O selo de verificado
   aumenta a confiança de quem instala pelo Cursor, VSCodium, Gitpod e outros editores que usam o Open VSX.

Depois da primeira publicação, posso montar um fluxo no GitHub Actions que publica nas duas lojas a cada
tag de versão.

## 3. Textos de divulgação

### LinkedIn (português)

> Quem usa o VS Code no dia a dia sabe: basta chegar um PDF para revisar ou assinar que lá vamos nós
> abrir outro programa.
>
> Por isso criei o **Inkseal**, uma extensão gratuita e de código aberto que transforma o VS Code em uma
> mesa completa de PDF:
>
> 🖍️ destaques e comentários com respostas e status de revisão
> 🗂️ miniaturas, reordenação de páginas e merge arrastando PDFs e imagens
> 🔎 busca no documento inteiro, sem diferenciar acentos
> ✍️ assinatura manuscrita e assinatura digital com certificado A1 da ICP-Brasil, aprovada no validar.iti.gov.br como assinatura eletrônica qualificada
>
> Tudo é salvo como anotação padrão de PDF, legível no Acrobat, no Preview e nos navegadores, e nada sai
> do seu computador.
>
> Instale pelo Marketplace ou pelo Open VSX procurando por "Inkseal". Sugestões e contribuições são muito
> bem-vindas: github.com/hsandmann/inkseal
>
> #VSCode #PDF #OpenSource #AssinaturaDigital #ICPBrasil

### LinkedIn / X (English)

> PDFs were the last thing that made me leave VS Code. Not anymore.
>
> Meet **Inkseal**, a free, open-source PDF viewer, editor and signer for VS Code:
> highlights and comment threads · thumbnails, reorder and merge by drag and drop · whole-document
> search · handwritten and certificate signatures (PAdES).
>
> Everything is saved as standard PDF annotations and stays on your machine.
>
> Search "Inkseal" in the Extensions view, or visit github.com/hsandmann/inkseal

### Reddit — r/vscode

**Title:** I built Inkseal: annotate, merge and digitally sign PDFs inside VS Code (free, MIT)

> I wanted the whole PDF workflow inside VS Code, not just a viewer, so I built it:
>
> - highlights, underline, strikeout, notes, ink, shapes, text boxes and images
> - comment threads with replies and review status, exportable to Markdown
> - thumbnail panel: reorder, rotate, delete pages, and drop PDFs or images to merge them
> - Cmd/Ctrl+F search that ignores case and accents
> - handwritten signatures and PAdES signatures with a .pfx/.p12 certificate, with an optional trusted timestamp
>
> Annotations are standard PDF objects (they show up in Acrobat, Preview and browsers) and saves are
> incremental, so existing signatures stay valid. No account, no cloud, no telemetry.
>
> Marketplace and Open VSX: search "Inkseal". Source: https://github.com/hsandmann/inkseal.
> Feedback and feature requests welcome!

### Hacker News — Show HN

**Title:** Show HN: Inkseal – annotate, merge and sign PDFs in VS Code

> Inkseal is a VS Code extension that renders PDFs with PDF.js and writes standard annotations back into
> the file as incremental updates, so the original bytes (and any earlier signatures) are never rewritten.
> It also builds PAdES signatures (Cryptographic Message Syntax (CMS) SignedData with
> signing-certificate-v2 and an optional Request for Comments (RFC) 3161 timestamp) from Public-Key
> Cryptography Standards (PKCS) #12 certificate files, including the Brazilian ICP-Brasil policy, which took some
> digging: the policy hash validators expect is the one embedded in the policy file, not the hash of the
> file. MIT licensed: https://github.com/hsandmann/inkseal

## 4. Para virar referência

- **Primeiras avaliações:** peça a colegas e alunos que usarem a extensão uma avaliação sincera nas
  lojas. As primeiras notas pesam muito na ordem da busca.
- **Repositório:** suba `media/marketplace/social.png` como *social preview* (Settings › General),
  adicione os tópicos `vscode-extension`, `pdf`, `pdf-annotation`, `digital-signature`, `pades` e
  `icp-brasil`, ligue as Discussions e crie modelos de issue para bugs e ideias.
- **Listas e comunidades:** abra um pull request na lista
  [awesome-vscode](https://github.com/viatsko/awesome-vscode) e divulgue em comunidades de pesquisa,
  jurídicas e de contabilidade, onde PDF assinado é rotina.
- **Ritmo:** responda issues rápido e publique versões pequenas e frequentes, cada uma com CHANGELOG. A
  página da loja mostra a data da última atualização.
- **Próximos passos que mais pedem:** certificados A3 em token ou cartão (pelo padrão PKCS #11), assinaturas de longo
  prazo (PAdES B-LT e B-LTA), preenchimento de formulários e verificação da cadeia de confiança no
  painel.

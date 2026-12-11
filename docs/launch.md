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

- **Nome:** Inkseal PDF Viewer, Editor & Signer (em português: Inkseal PDF: Visualizador, Editor e
  Assinador). As duas lojas dão mais peso ao nome que à descrição e às tags: ter "PDF Viewer", "Editor" e
  "Signer" no nome sobe a extensão nessas buscas. Com só "Inkseal PDF" ela caiu para 35º em `pdf viewer`.
- **Descrição curta:** View, annotate, review and sign PDFs without leaving VS Code: highlights, comment
  threads, drawing, find, page thumbnails, merge by drag and drop, handwritten and certificate signatures
  (PAdES, ICP-Brasil). Saved as standard PDF.
- **Categorias:** Visualization, Education, Other
- **Banner:** azul-claro `#E0F2FE`, tema claro (combina com o ícone)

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

Estes passos envolvem contas, termos de uso e tokens, então ficam com você. Desde 1º de dezembro de 2026
o Azure DevOps não aceita mais tokens de acesso pessoal globais (PAT, *Personal Access Token*), que eram
o caminho do `vsce login`. Por isso a primeira versão vai para a loja da Microsoft por upload do arquivo
`.vsix` e as seguintes saem pelo GitHub Actions com publicação confiável (*Trusted Publishing*), sem
token guardado em lugar nenhum.

Antes de tudo, gere o pacote: `npm run package` cria `inkseal-0.1.0.vsix` na raiz do repositório.

### Visual Studio Marketplace (Microsoft)

1. Entre em [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) com sua
   conta Microsoft e clique em **Create publisher**.
   - **ID:** `hsandmann` (igual ao campo `publisher` do `package.json`; não pode ser trocado depois)
   - **Name:** o nome exibido na loja, por exemplo `Humberto Sandmann`
   - Os demais campos são opcionais (site, e-mail de contato, logotipo).
2. Na página do publisher, clique em **+ New extension › Visual Studio Code** e envie o
   `inkseal-0.1.0.vsix`. A loja verifica o pacote em alguns minutos e a página fica pública em
   `marketplace.visualstudio.com/items?itemName=hsandmann.inkseal`.
3. Ainda na página do publisher, abra **Trusted Publishing**, expanda **Create** e preencha:
   - **Policy name:** `GitHub release`
   - **Repository owner:** `hsandmann`
   - **Repository:** `inkseal`
   - **Workflow:** `publish.yml`
   - **Environment:** deixe vazio

   Se a conta que criou a política sair de **Members**, a publicação pelo GitHub Actions pode falhar
   com 401 (*token could not be exchanged for the specified publisher*). Foi o que aconteceu na 0.1.3:
   voltou a funcionar depois de criar a política com a conta que ficou como Owner e apagar a antiga.

### Open VSX (Eclipse Foundation)

1. Crie uma conta em [accounts.eclipse.org](https://accounts.eclipse.org/user/register) e preencha o
   campo **GitHub Username** com `hsandmann`.
2. Entre em [open-vsx.org](https://open-vsx.org) com o GitHub. Em **Settings › Profile**, clique em
   **Log in with Eclipse**, depois em **Show Publisher Agreement**, leia até o fim e clique em **Agree**.
3. Em **Settings › Access Tokens**, clique em **Generate New Token**, dê uma descrição (por exemplo
   `primeira publicação`) e copie o token, que só aparece uma vez.
4. No repositório, rode:

   ```bash
   npx ovsx create-namespace hsandmann -p <token>
   npx ovsx publish inkseal-0.1.0.vsix -p <token>
   ```

5. Abra uma issue em [EclipseFdn/open-vsx.org](https://github.com/EclipseFdn/open-vsx.org/issues/new/choose)
   pedindo a posse do namespace `hsandmann` e citando o repositório `github.com/hsandmann/inkseal`. Quem
   cria o namespace entra só como colaborador. Com a posse, a extensão ganha o selo de verificada, que pesa para quem
   instala pelo Cursor, VSCodium, Windsurf, Gitpod e outros editores que usam o Open VSX.
6. Depois da posse concedida, em **Settings › Trusted Publishers**, escolha o namespace `hsandmann`, o
   provedor **GitHub Actions** e preencha **Organization or User name** `hsandmann`, **Repository name**
   `inkseal`, **Workflow filename** `publish.yml` e **Environment name** vazio. Em seguida apague o
   token em **Access Tokens**, que não será mais necessário.

### Próximas versões

O fluxo `.github/workflows/publish.yml` publica nas duas lojas quando uma tag de versão chega ao
GitHub. Ele confere se a tag bate com o `package.json`, roda os testes, gera o pacote e o envia às duas
lojas com o mesmo arquivo.

```bash
# atualize o CHANGELOG.md e depois:
npm version patch          # 0.1.0 → 0.1.1, cria o commit e a tag v0.1.1 (minor para 0.2.0)
git push --follow-tags
```

O andamento aparece na aba **Actions** do repositório e o `.vsix` publicado fica anexado à execução.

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
- **Repositório:** as Discussions estão ligadas e há modelos de issue para bugs e ideias. Divulgue o
  link das Discussions para perguntas, que contam a favor na página da loja.
- **Listas e comunidades:** abra um pull request na lista
  [awesome-vscode](https://github.com/viatsko/awesome-vscode) e divulgue em comunidades de pesquisa,
  jurídicas e de contabilidade, onde PDF assinado é rotina.
- **Ritmo:** responda issues rápido e publique versões pequenas e frequentes, cada uma com CHANGELOG. A
  página da loja mostra a data da última atualização.
- **Próximos passos que mais pedem:** certificados A3 em token ou cartão (pelo padrão PKCS #11), assinaturas de longo
  prazo (PAdES B-LT e B-LTA), preenchimento de formulários e verificação da cadeia de confiança no
  painel.

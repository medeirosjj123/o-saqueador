# O Saqueador

![O Saqueador](public/img/og.jpg)

O informante pirata do Código Livre, feito para **vender site para negócio local**. Você diz o ramo e o bairro; ele volta com as empresas, mostra quem não aparece no Google e já prepara a abordagem.

- **Print do Google** da palavra que o cliente digita, com a sua mensagem pronta, direto no WhatsApp.
- **Posição de cada empresa** nos 50 primeiros resultados, e quem nem site tem.
- **Analisar:** abre o site, mede velocidade e peso, confere links quebrados e SEO técnico, e escreve a mensagem com IA.
- **Relatório em PDF** para mandar ao dono, com alertas crítico, atenção e bom, plano de 30 dias editável.
- Busca no Google Maps (DataForSEO, ou a sua chave do serper.dev) com telefone, WhatsApp, e-mail, Instagram e site.
- Opcional: seu WhatsApp conectado, com fila, respostas em roteiro e um mini CRM das conversas.
- Login por código no e-mail: só entra quem você cadastrar.

## Como instalar

**Na dúvida, comece pela opção 1.** Ela é a mais simples e você pode ligar o WhatsApp depois, sem refazer nada.

### 1. Só na Cloudflare
Para achar empresas e chamar uma por uma. O botão de WhatsApp abre a conversa e você envia.

➡️ **[Instalar na Cloudflare](docs/instalacao-cloudflare.md)**

### 2. Cloudflare + WhatsApp automático
Tudo da opção 1, mais fila de envio, respostas automáticas e as conversas dentro do site. Precisa também de um servidor pequeno, que só segura a conexão do WhatsApp.

➡️ Faça a opção 1 e depois **[ligue a antena do WhatsApp](docs/antena.md)**

### 3. Tudo no seu servidor
Os mesmos recursos da opção 2, sem usar a Cloudflare.

➡️ **[Instalar na VPS](docs/instalacao-vps.md)**

Depois de instalado, veja [como usar e como abordar](docs/uso.md).

## Antes de usar
- A conexão do WhatsApp **não é oficial** ([Baileys](https://github.com/WhiskeySockets/Baileys)). O número pode ser banido; use um chip separado e mande pouco.
- Os contatos são dados públicos de empresas. Siga a LGPD, respeite quem pedir para parar e não venda a lista.
- As buscas custam dinheiro nas contas que você configurar (DataForSEO ou serper.dev).

## Para quem vai mexer no código
Node 24 ou mais novo, sem etapa de build.

```sh
pnpm install
cp .dev.vars.example .dev.vars   # preencha; com DEV=1 o código de login sai no terminal
pnpm dev                         # http://localhost:3000
pnpm test && pnpm typecheck
```

| Pasta | O que tem |
|---|---|
| `src/search` | DataForSEO, serper.dev, geocodificação, limites e cache |
| `src/enrich` | visita aos sites, com bloqueio de endereços internos |
| `src/whatsapp` | fila, respostas, conversas e a conexão |
| `src/antenna` | a ponte entre a Cloudflare e o servidor do WhatsApp |
| `public` | as telas (HTML, CSS e JavaScript puros) |

## Licença
[MIT](LICENSE).

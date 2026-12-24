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

### 1. No seu computador (de graça)
O jeito mais fácil, com tudo incluído, inclusive o WhatsApp.

➡️ **[Rodar no seu computador](docs/instalacao-local.md)**

### 2. Na sua VPS
Para ficar no ar o dia todo e dar acesso a outras pessoas.

➡️ **[Instalar na VPS](docs/instalacao-vps.md)**

### Cloudflare (versão antiga)
Exige o plano pago de US$ 5 por mês e **não recebe mais novidades**. Ficou parada na versão [`cloudflare-2026-12-23`](docs/instalacao-cloudflare.md).

Depois de instalado, veja [como usar e como abordar](docs/uso.md).

## Antes de usar
- A conexão do WhatsApp **não é oficial** ([Baileys](https://github.com/WhiskeySockets/Baileys)). O número pode ser banido; use um chip separado e mande pouco.
- Os contatos são dados públicos de empresas. Siga a LGPD, respeite quem pedir para parar e não venda a lista.
- As buscas custam dinheiro nas contas que você configurar (DataForSEO ou serper.dev).

## Para quem vai mexer no código
Node 24 ou mais novo, sem etapa de build.

```sh
pnpm install
node scripts/preparar.ts        # cria o .dev.vars; preencha o DataForSEO
pnpm dev                         # http://localhost:3000
pnpm test && pnpm typecheck
```

| Pasta | O que tem |
|---|---|
| `src/search` | DataForSEO, serper.dev, geocodificação, limites e cache |
| `src/enrich` | visita aos sites, com bloqueio de endereços internos |
| `src/whatsapp` | fila, respostas, conversas e a conexão |
| `src/antenna` | a ponte entre a versão Cloudflare e o servidor do WhatsApp |
| `public` | as telas (HTML, CSS e JavaScript puros) |

## Licença
[MIT](LICENSE).

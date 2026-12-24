# Instalar na Cloudflare

> **Versão parada.** A Cloudflare não recebe mais novidades. Para instalar ou atualizar, prefira o [seu computador](instalacao-local.md) ou a [VPS](instalacao-vps.md).

## Você vai precisar de
1. Conta na [Cloudflare](https://dash.cloudflare.com) no **plano de US$ 5 por mês**. No gratuito, o limite por acesso não chega para ler os sites, conferir os links e tirar o print.
2. [Node 24](https://nodejs.org) no seu computador.
3. Conta no [DataForSEO](https://dataforseo.com) com saldo (login e senha de API).
4. Um servidor SMTP com TLS na **porta 465** para os códigos de acesso (ex.: Elastic Email, com remetente verificado). Depois de entrar, dá para trocar pelo Brevo ou SendGrid em **Capitão > Chaves**.
5. Chave do PageSpeed Insights (grátis), para velocidade e peso no relatório.
6. Opcional: chave do Google (Geocoding API) e chave da OpenAI ou Anthropic, para a IA escrever as mensagens (pode cadastrar depois em **Capitão > Chaves**).

## Passos
Dentro da pasta do projeto:

```sh
npm install -g pnpm
pnpm install
npx wrangler@4 login
npx wrangler@4 d1 create saqueador
```

1. O último comando mostra um `database_id`. Cole em `wrangler.jsonc`, no lugar de `COLE_O_ID_DO_SEU_BANCO`.
2. Crie as tabelas:
   ```sh
   npx wrangler@4 d1 migrations apply saqueador --remote
   ```
3. Publique pela primeira vez. No final aparece o endereço do seu site (`https://saqueador.<seu-subdomínio>.workers.dev`):
   ```sh
   npx wrangler@4 deploy
   ```
4. Ponha esse endereço em `PUBLIC_URL`, no `wrangler.jsonc`, e publique de novo.
5. Grave as senhas, uma por vez. Cada comando pede o valor sem mostrar na tela:
   ```sh
   for nome in ADMIN_EMAIL DATAFORSEO_LOGIN DATAFORSEO_PASSWORD SMTP_HOST SMTP_USER SMTP_PASSWORD SMTP_FROM; do
     npx wrangler@4 secret put $nome
   done
   openssl rand -hex 32 | npx wrangler@4 secret put KEY_SECRET
   ```
   Opcionais: `GOOGLE_API_KEY` e `PSI_API_KEY`.
6. Abra o site, entre com o `ADMIN_EMAIL` e cadastre quem pode usar em **Capitão**.

## Atualizar uma instalação antiga
Baixe a versão nova por cima, **sem trocar o seu `wrangler.jsonc`**, e rode nesta ordem. O banco vem primeiro: sem isso o site novo dá erro.

```sh
pnpm install
npx wrangler@4 d1 migrations apply saqueador --remote
npx wrangler@4 deploy
```

Se você usa a antena do WhatsApp, [atualize ela também](antena.md#atualizar): sem isso o envio com print falha.

## Domínio próprio
Em `wrangler.jsonc`, acrescente a linha abaixo, troque o `PUBLIC_URL` e publique:

```jsonc
"routes": [{ "pattern": "saqueador.seudominio.com.br", "custom_domain": true }],
```

Para o link compartilhado mostrar a sua imagem, troque o endereço nas linhas `og:url` e `og:image` de `public/index.html`.

## WhatsApp
Sem a antena, o botão de WhatsApp abre a conversa para você enviar. Para ter fila e respostas automáticas, siga [docs/antena.md](antena.md).

## Se algo der errado
`npx wrangler@4 tail` mostra os erros ao vivo. Se o código de login não chegar, confira se o e-mail está cadastrado, os dados `SMTP_*`, o remetente verificado e a caixa de spam.

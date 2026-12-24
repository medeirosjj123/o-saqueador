# Rodar no seu computador (de graça)

Não precisa de servidor, domínio nem plano pago. Os dados ficam no seu computador. Só as buscas custam, na sua conta do DataForSEO.

## Você vai precisar de
1. [Node 24](https://nodejs.org) ou mais novo.
2. Conta no [DataForSEO](https://dataforseo.com) com saldo: login e senha de **API**.

## Passos
No Terminal (no Windows, PowerShell), dentro da pasta do projeto:

```sh
npm install -g pnpm
pnpm install
node scripts/preparar.ts
```

Abra o arquivo `.dev.vars` e preencha `DATAFORSEO_LOGIN` e `DATAFORSEO_PASSWORD`. Depois:

```sh
pnpm local
```

Abra **http://localhost:3000**. Você entra direto, sem código.

## Saiba que
- **O computador precisa ficar ligado, sem dormir,** enquanto a fila do WhatsApp envia. No Mac: `caffeinate -i pnpm local`.
- **O WhatsApp** você conecta pelo QR, em Configurações.
- **IA e velocidade do site:** cadastre a chave da OpenAI ou Anthropic em **Capitão > Chaves**. A do PageSpeed (grátis) também.
- **Porta 3000 ocupada:** no `.dev.vars`, troque `PORT` e o número em `PUBLIC_URL`.
- **Não exponha na internet** esta configuração: ela entra sem senha. Para isso, use o [guia da VPS](instalacao-vps.md).

## Atualizar
Baixe a versão nova por cima (o `.dev.vars` e a pasta `data` ficam) e rode `pnpm install` e `pnpm local`.

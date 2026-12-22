# Antena do WhatsApp

A Cloudflare não segura a conexão aberta do WhatsApp. A antena é um programa pequeno que faz só isso, num servidor seu. Fila, respostas e conversas continuam na Cloudflare.

Ela **liga para a Cloudflare**: não precisa de domínio nem de porta aberta no servidor.

## Você vai precisar de
- O site já publicado ([instalacao-cloudflare.md](instalacao-cloudflare.md)).
- Um servidor Linux x86-64 com systemd (Ubuntu ou Debian), com `curl` e `xz`.

## Passos
1. No seu computador, na pasta do projeto, crie a senha que os dois lados vão usar e guarde na Cloudflare:
   ```sh
   SENHA=$(openssl rand -hex 32)
   echo "$SENHA" | npx wrangler@4 secret put ANTENNA_SECRET
   echo "$SENHA"   # copie para o passo 3
   ```
2. Copie a pasta do projeto para o servidor.
3. No servidor, crie `/etc/saqueador-antena.env`:
   ```
   CLOUD_URL=https://o-endereco-do-seu-site
   ANTENNA_SECRET=a-senha-do-passo-1
   WA_SECRET=outra-senha-de-64-caracteres   (gere com: openssl rand -hex 32)
   ```
   Depois: `chmod 600 /etc/saqueador-antena.env`
4. Dentro da pasta, como root: `sh deploy/antena.sh`
5. No site, abra **Configurações > WhatsApp** e leia o QR.

## Conferir
`journalctl -u saqueador-antena -n 50` deve mostrar `antena ligada na nuvem`.

## Atualizar
Copie os arquivos novos e rode `sh deploy/antena.sh` de novo.

## Quantos números cabem
Ainda não foi medido com muita gente. A memória do serviço é limitada a 1,5 GB; comece com poucos e acompanhe com `systemctl status saqueador-antena`.

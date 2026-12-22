# Instalar na VPS (sem Cloudflare)

## Você vai precisar de
1. Uma VPS com Ubuntu ou Debian e uns 2 GB de memória livres.
2. Um endereço (ex.: `saqueador.seudominio.com.br`) com um registro DNS tipo A apontando para o IP da VPS.
3. Conta no [DataForSEO](https://dataforseo.com) com saldo: login e senha de API.
4. Um servidor SMTP para os códigos de acesso (ex.: Elastic Email, com remetente verificado): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` e `SMTP_FROM`.
5. Opcional: chave do Google com a Geocoding API. Restrinja a chave a essa API e ao IP da VPS. Sem ela, o mapa usa o OpenStreetMap.

## Passos
1. Copie a pasta do projeto para a VPS e entre nela.
2. `sh scripts/install.sh` (como root). Na primeira vez ele instala tudo e cria o arquivo de configuração.
3. `nano /etc/saqueador.env` e preencha. Em `PUBLIC_URL` ponha o endereço com `https://`. Se a porta 3000 estiver ocupada, mude `PORT`.
4. `sh scripts/install.sh` de novo. Ele liga o serviço.
5. Aponte o seu proxy para a porta. Com Caddy:
   ```
   saqueador.seudominio.com.br {
     reverse_proxy 127.0.0.1:3000
   }
   ```
6. Abra o endereço, entre com o `ADMIN_EMAIL` e cadastre os alunos em **Capitão**.

## Cópia de segurança
Já fica agendada todo dia, em `/var/lib/saqueador/backups`, com 7 dias guardados.

Para voltar uma cópia: `systemctl stop saqueador`, `cp /var/lib/saqueador/backups/saqueador-AAAA-MM-DD.db /var/lib/saqueador/saqueador.db`, `rm -f /var/lib/saqueador/saqueador.db-wal /var/lib/saqueador/saqueador.db-shm`, `chown saqueador: /var/lib/saqueador/saqueador.db` e `systemctl start saqueador`.

## Atualizar
Copie os arquivos novos e rode `sh scripts/install.sh`.

## Se algo der errado
`journalctl -u saqueador -n 100`
- "Faltam variáveis: …": preencha no `/etc/saqueador.env`.
- O código não chega: confira os dados `SMTP_*`, o remetente verificado e a caixa de spam.
- "O Saqueador não conseguiu olhar agora": confira login, senha e saldo do DataForSEO.

## Cole na sua IA
```
Leia o docs/instalacao-vps.md deste projeto e me ajude a instalar na minha VPS, um passo por vez.
Nunca peça para eu colar senha ou chave no chat: me diga onde colar no arquivo /etc/saqueador.env.
```

# Notificações diárias — backend no Cloudflare Worker (gratuito)

O app já traz a tela de ajustes (menu ⋮ → Notificações). O servidor de envio
é este Worker + um banco D1, no plano gratuito da Cloudflare. Ele substitui o
desenho anterior em Supabase (arquivado em `../supabase/`, só referência): o
plano gratuito do Supabase já tinha 2 projetos ativos, e aqui não há esse
limite. O contrato HTTP é o mesmo — no app só muda a URL em
`js/notificacoesConfig.js`.

Peças:

- `src/index.js` — rotas do aparelho (`?acao=vapid`, `inscrever`, `atualizar`,
  `abriu`, `teste`, `desativar`) e o envio agendado no handler `scheduled`
  (cron trigger a cada 15 min; não há rota HTTP de envio nem segredo de cron).
- `src/logica.js` — lógica pura compartilhada (horários, janela, supressão,
  conteúdo), testável em Node.
- `src/webpush.js` — Web Push com WebCrypto puro, sem dependências: VAPID
  (JWT ES256) + payload criptografado `aes128gcm` (RFC 8291).
- `schema.sql` — tabelas do D1 (`push_inscricoes`, `push_envios` com
  deduplicação 1 aviso/tipo/dia local, `app_config` com o par VAPID gerado
  pelo Worker na primeira chamada; a chave privada nunca sai do D1).

## Passo a passo do deploy (com login do Eder)

Pré-requisito: Node.js instalado. Todos os comandos dentro de `cloudflare/`.

1. **Entrar na conta** (abre o navegador; login é do Eder, nenhuma senha ou
   token passa pelo chat nem pelo repo):
   ```bash
   npx wrangler login
   ```
2. **Criar o banco D1** e copiar o `database_id` que o comando mostrar para
   `wrangler.toml` (substituir o placeholder de zeros; é um identificador,
   não um segredo):
   ```bash
   npx wrangler d1 create liturgia-notificacoes
   ```
3. **Criar as tabelas:**
   ```bash
   npx wrangler d1 execute liturgia-notificacoes --remote --file schema.sql
   ```
4. **Publicar o Worker:**
   ```bash
   npx wrangler deploy
   ```
   A saída mostra a URL, no formato
   `https://liturgia-notificacoes.<subdominio>.workers.dev`
   (subdomínio esperado da conta: `catequeseemcancao`, confirmar na saída).
5. **Apontar o app para o servidor:** em `js/notificacoesConfig.js`, preencher
   ```js
   export const URL_NOTIFICACOES = 'https://liturgia-notificacoes.<subdominio>.workers.dev';
   ```
   subir o número em `versao.js` (de 1.17.0 para 1.17.1) e publicar o app.

## Conferência rápida (sem segredo nenhum)

```bash
# Chave pública VAPID (gera o par na primeira chamada e guarda no D1)
curl 'https://liturgia-notificacoes.<subdominio>.workers.dev/?acao=vapid'

# Inscrições gravadas (contagem)
npx wrangler d1 execute liturgia-notificacoes --remote \
  --command "SELECT COUNT(*) AS inscricoes FROM push_inscricoes"
```

Logs do envio agendado: `npx wrangler tail` (o cron roda a cada 15 min).

## Teste no celular

1. Abrir o app atualizado → menu ⋮ → **Notificações** → ativar e aceitar a permissão.
2. **Enviar notificação de teste** chega e abre o app ao tocar.
3. Mudar o horário do santo para daqui a ~20 minutos, fechar o app e aguardar
   (o cron roda a cada 15 min, então o aviso chega por volta do horário).
   Repetir com a Reflexão (12:00 por padrão): o aviso traz a frase-foco e a
   pergunta da Lectio do Estudo Bíblico e, ao tocar, abre a reflexão completa
   lá. Conferir também que desligar/mudar o horário de um tipo não afeta os
   outros dois.
4. Supressão: com “Não avisar se eu já abri o app hoje” ligado, abrir o app
   antes do horário do Evangelho e confirmar que o aviso não vem.
5. Desligar um tipo (só o outro continua) e desligar tudo (param os avisos e
   a inscrição é apagada do D1).

## Limites honestos

- Horário é “por volta de”: cron de 15 min + entrega Google/Apple.
- Celular desligado/sem rede: o push espera até 3h (TTL) e depois expira.
- Se a Liturgia Diária API cair na janela do aviso, aquele aviso é pulado
  (tenta de novo nas janelas seguintes dentro de 3h) — melhor não mandar do
  que mandar leitura errada. Vale o mesmo para a Reflexão: ela é lida direto
  do Estudo Bíblico publicado (ederdandan.github.io/estudo-biblico-catolico)
  na hora do envio, sem cópia neste repo; se a fonte não responder ou não
  tiver o conteúdo do dia, o aviso é pulado. Alterar o texto lá reflete aqui.
- Plano gratuito da Cloudflare (conferir os números atuais antes de divulgar
  em larga escala): Workers com cota diária de requisições bem acima do uso
  deste app (cron a cada 15 min = 96 execuções/dia + chamadas dos aparelhos)
  e D1 gratuito com espaço e leituras/escritas diárias folgados para
  inscrições e envios. Sem cartão e sem custo neste volume.
- Sem login e sem dados pessoais: o D1 guarda só a inscrição push, o hash do
  token do aparelho, fuso, preferências de horário e a data do último acesso.

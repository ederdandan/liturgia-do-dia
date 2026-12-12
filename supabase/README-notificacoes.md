# Notificações diárias — como ligar o backend

O app já traz a tela de ajustes (menu ⋮ → Notificações) e já aponta para o
servidor em `js/notificacoesConfig.js`. Falta publicar o servidor.

**Onde roda (decisão de Eder, 12/12/2026):** no projeto Supabase **existente
do Ministério Sagrada Família** (ref `dserlvoczufaiiapixst`), compartilhado —
o plano gratuito já tinha 2 projetos ativos e não cabia um projeto novo só
para o Liturgia.

**Namespace próprio, para nunca colidir com o Sagrada Família** (que já tem
`app_config`, `push_envios`, `push_subscriptions` e a função
`lembrete-missa`):

| Peça | Nome |
|---|---|
| Tabelas | `liturgia_push_inscricoes`, `liturgia_push_envios`, `liturgia_app_config` |
| Edge Function | `liturgia-notificacoes` (`supabase/functions/liturgia-notificacoes/`) |
| Job do pg_cron | `liturgia-notificacoes` (a cada 15 min) |
| Segredos | `LITURGIA_CRON_SECRET` (obrigatório), `LITURGIA_VAPID_SUBJECT` (opcional) |

Nada daqui lê, altera ou apaga tabelas, funções, jobs ou segredos do
Sagrada Família. Ao mexer no painel, confira sempre o prefixo `liturgia_`.

## Passo a passo (deploy)

1. **Criar as tabelas:** no painel do projeto do Sagrada Família →
   SQL Editor → colar `supabase/schema-notificacoes.sql` → Run.
   O script é idempotente e só cria objetos `liturgia_*`.
2. **Publicar a função** (são dois arquivos: `index.ts` + `logica.js`, por
   isso vai pela CLI, não colando no painel):
   ```bash
   supabase link --project-ref dserlvoczufaiiapixst
   supabase secrets set LITURGIA_CRON_SECRET=<valor-aleatorio-forte>
   supabase functions deploy liturgia-notificacoes --no-verify-jwt
   ```
   O `--no-verify-jwt` é intencional: não há login; quem autoriza cada rota
   do aparelho é o token dele (só o hash fica no banco) e, no envio
   agendado, o `LITURGIA_CRON_SECRET`. Opcional:
   `supabase secrets set LITURGIA_VAPID_SUBJECT=mailto:<email>` (sem ele, usa
   o e-mail padrão do código). Nenhum segredo vai para o repo nem para o chat.
3. **Agendar:** SQL Editor → colar `supabase/cron-notificacoes.sql` trocando
   `<LITURGIA_CRON_SECRET>` pelo mesmo valor do passo 2 **só na hora de
   executar** → Run. (Se o job `liturgia-notificacoes` já existir, o script
   o reagenda; os jobs do Sagrada Família não são tocados.)
4. **Publicar o app:** `js/notificacoesConfig.js` já traz a URL
   `https://dserlvoczufaiiapixst.supabase.co/functions/v1/liturgia-notificacoes`
   e `versao.js` já está em 1.17.1 — é só mergear/publicar no GitHub Pages
   depois dos passos 1–3 conferidos.

## Conferência rápida (sem segredo no chat)

```bash
# Chave pública VAPID (gera o par na primeira chamada e guarda em liturgia_app_config)
curl 'https://dserlvoczufaiiapixst.supabase.co/functions/v1/liturgia-notificacoes?acao=vapid'

# Simulação do envio agendado (não envia nada; exige o segredo no header)
curl -X POST 'https://dserlvoczufaiiapixst.supabase.co/functions/v1/liturgia-notificacoes' \
  -H 'Content-Type: application/json' -H 'x-cron-secret: <LITURGIA_CRON_SECRET>' \
  -d '{"acao":"agendado","simular":true}'
```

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
   a inscrição é apagada — conferir em Table Editor → `liturgia_push_inscricoes`).

## Limites honestos

- Horário é “por volta de”: cron de 15 min + entrega Google/Apple.
- Celular desligado/sem rede: o push espera até 3h (TTL) e depois expira.
- Se a Liturgia Diária API cair na janela do aviso, aquele aviso é pulado
  (tenta de novo nas janelas seguintes dentro de 3h) — melhor não mandar do
  que mandar leitura errada. Vale o mesmo para a Reflexão: ela é lida direto
  do Estudo Bíblico publicado (ederdandan.github.io/estudo-biblico-catolico)
  na hora do envio, sem cópia neste repo; se a fonte não responder ou não
  tiver o conteúdo do dia, o aviso é pulado. Alterar o texto lá reflete aqui.
- O projeto é compartilhado com o Sagrada Família: os limites do plano
  gratuito (invocações, banco) valem para os dois apps juntos. Conferir
  antes de divulgar em larga escala.
- Se um dia o Liturgia ganhar projeto próprio, a mudança é: rodar schema +
  função + cron lá e trocar a URL em `js/notificacoesConfig.js` (as
  inscrições dos aparelhos teriam que se reinscrever, pois o par VAPID muda).

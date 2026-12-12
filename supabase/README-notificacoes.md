# Notificações diárias — como ligar o backend

> **ARQUIVADO (12/12/2026).** O backend vigente é o Cloudflare Worker em
> `../cloudflare/` (ver `../cloudflare/README-cloudflare.md`): o plano
> gratuito do Supabase já tinha 2 projetos ativos (Imprimolde e
> SagradaFamilia), então não dava para criar um terceiro. Esta pasta fica só
> como referência histórica do desenho anterior — não publicar.

O app já traz a tela de ajustes (menu ⋮ → Notificações). Falta o servidor de
envio: um projeto Supabase **novo, só deste app** (não reutilizar o do
Ministério Sagrada Família), no plano gratuito.

## Passo a passo

1. **Criar o projeto** no painel do Supabase (nome sugerido: `LiturgiaDoDia`,
   região mais próxima do Brasil disponível no plano gratuito). Guardar a
   senha do banco no cofre de senhas — ela não vai para o chat nem para o repo.
2. **Criar as tabelas:** SQL Editor → colar `supabase/schema-notificacoes.sql` → Run.
3. **Publicar a função** (são dois arquivos: `index.ts` + `logica.js`, por isso
   vai pela CLI, não colando no painel):
   ```bash
   supabase link --project-ref <ref-do-projeto>
   supabase secrets set CRON_SECRET=<valor-aleatorio-forte>
   supabase functions deploy notificacoes --no-verify-jwt
   ```
   O `--no-verify-jwt` é intencional: não há login; quem autoriza cada rota é
   o token do aparelho (hash no banco) e, no envio agendado, o `CRON_SECRET`.
4. **Agendar:** SQL Editor → colar `supabase/cron-notificacoes.sql` trocando
   `<ref-do-projeto>` e `<CRON_SECRET>` **só na hora de executar** → Run.
5. **Apontar o app para o servidor:** em `js/notificacoesConfig.js`, preencher
   ```js
   export const URL_NOTIFICACOES = 'https://<ref-do-projeto>.supabase.co/functions/v1/notificacoes';
   ```
   e publicar o app (a versão já está em 1.17.0; se publicar de novo depois,
   subir o número em `versao.js`).

## Conferência rápida (sem segredo no chat)

```bash
# Chave pública VAPID (gera o par na primeira chamada)
curl 'https://<ref-do-projeto>.supabase.co/functions/v1/notificacoes?acao=vapid'

# Simulação do envio agendado (não envia nada; exige o segredo no header)
curl -X POST 'https://<ref-do-projeto>.supabase.co/functions/v1/notificacoes' \
  -H 'Content-Type: application/json' -H 'x-cron-secret: <CRON_SECRET>' \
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
   a inscrição é apagada — conferir em Table Editor → `push_inscricoes`).

## Limites honestos

- Horário é “por volta de”: cron de 15 min + entrega Google/Apple.
- Celular desligado/sem rede: o push espera até 3h (TTL) e depois expira.
- Se a Liturgia Diária API cair na janela do aviso, aquele aviso é pulado
  (tenta de novo nas janelas seguintes dentro de 3h) — melhor não mandar do
  que mandar leitura errada. Vale o mesmo para a Reflexão: ela é lida direto
  do Estudo Bíblico publicado (ederdandan.github.io/estudo-biblico-catolico)
  na hora do envio, sem cópia neste repo; se a fonte não responder ou não
  tiver o conteúdo do dia, o aviso é pulado. Alterar o texto lá reflete aqui.
- Plano gratuito: conferir os limites do projeto antes de divulgar em larga escala.

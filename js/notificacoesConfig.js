// Endereço do servidor de notificações: Edge Function liturgia-notificacoes
// no projeto Supabase do Ministério Sagrada Família (compartilhado, com
// namespace liturgia_* próprio — ver supabase/README-notificacoes.md).
//
// Nenhuma chave vai aqui: a chave pública VAPID é buscada no servidor e a
// privada nunca sai dele. Se um dia o backend mudar de projeto, é só trocar
// esta URL (vazio = serviço desligado, a folha avisa e o app funciona normal).
export const URL_NOTIFICACOES = 'https://dserlvoczufaiiapixst.supabase.co/functions/v1/liturgia-notificacoes';

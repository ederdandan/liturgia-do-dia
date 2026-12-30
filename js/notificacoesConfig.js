// Endereço da Central de Avisos (Cloudflare Worker + D1, plano gratuito),
// compartilhada com o Orações Católicas; este app é o /liturgia dela.
//
// Nenhuma chave vai aqui: a chave pública VAPID é buscada no servidor e a
// privada nunca sai dele. Se um dia o backend mudar de projeto, é só trocar
// esta URL (vazio = serviço desligado, a folha avisa e o app funciona normal).
export const URL_NOTIFICACOES = 'https://central-avisos.catequeseemcancao.workers.dev/liturgia';

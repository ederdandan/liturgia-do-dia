// Endereço do servidor de notificações (Cloudflare Worker, ver cloudflare/).
//
// PREENCHER quando o Worker for publicado (deploy com login do Eder):
//   export const URL_NOTIFICACOES = 'https://liturgia-notificacoes.<subdominio>.workers.dev';
//
// Enquanto estiver vazio, a folha de ajustes mostra que o serviço está sendo
// ligado e o resto do app funciona normalmente. Nenhuma chave vai aqui:
// a chave pública VAPID é buscada no servidor e a privada nunca sai dele.
export const URL_NOTIFICACOES = '';

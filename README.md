# Achadinhos Kop

Site independente para afiliados da Shopee Brasil. Cada conta tem uma instância própria na Evolution, credenciais da Shopee, filtros, grupos e histórico separados. Somente texto com preço, aviso de afiliado e offerLink da busca autenticada. Não lê conversas nem solicita lista de participantes. Sem dependência do Menu Kopcode ou do BOT-DISPAROS.

## Instalar no EasyPanel

1. Crie um serviço App a partir do GitHub KOPSELL/Achadinhos-Kop, branch main, build Dockerfile na raiz. Defina uma réplica, porta interna 3000 e domínio HTTPS próprio.
2. Antes de iniciar, monte um volume persistente em /data. O SQLite contém contas, sessões e histórico. Perder o volume apaga o vínculo das instâncias. Faça backups consistentes do banco e guarde a chave DATA_KEY separadamente.
3. Cadastre estas variáveis no serviço, fora do GitHub.

| Nome | Valor |
| --- | --- |
| APP_URL | Origem pública HTTPS exata do site sem barra final |
| EVOLUTION_URL | Endereço HTTPS da Evolution v2 sem /manager |
| EVOLUTION_API_KEY | Chave global da Evolution, usada pelo servidor para localizar e criar instâncias |
| DATA_KEY | 64 caracteres hexadecimais aleatórios, mantenha fixa |
| CRON_SECRET | Outro segredo aleatório com pelo menos 24 caracteres |
| INVITE_CODE | Código privado de cadastro, pelo menos 16 caracteres |

Para gerar um segredo no terminal com Node, execute `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` três vezes, com um resultado diferente por variável. Não envie segredos por chat. Troque o código de convite se necessário. Ele é compartilhado e permite criar contas. Use limites de acesso no proxy e mantenha o cadastro restrito durante o piloto.

4. Faça o deploy, crie uma conta com convite, leia o QR e escolha grupos autorizados. Cada afiliado informa o App ID e Secret de sua própria Open API da Shopee Brasil no painel. É necessário ter acesso aprovado. O QR conecta somente o WhatsApp. Confira na prévia o rastreamento do link na conta do afiliado antes de ativar.
5. No n8n importe n8n-Achadinhos-Kop.json como NOVO fluxo. No nó Acionar Achadinhos substitua a URL pelo APP_URL seguido de /tick. Crie credencial Header Auth com Name x-cron-token e Value igual a CRON_SECRET. Publique. Não altere os fluxos anteriores. O retorno HTTP 202 indica solicitação recebida, não entrega.
6. Comece por um grupo privado de teste, confirme a prévia, salve e ative. Sem ativação não há envios. Fechar a página ou sair da conta não pausa a automação. O botão Pausar impede próximos envios, mas um envio em curso pode terminar.

## Operação e limites

O servidor verifica contas ativas a cada 30 segundos e ao iniciar. O n8n pode também acionar /tick. Ambos usam a mesma fila e as mesmas travas por conta. Para interromper os envios use Pausar no painel, pois desligar apenas o n8n não pausa o robô. GET /status mostra a última verificação do agendador sem dados das contas. Por padrão o robô verifica uma busca a cada 10 minutos, das 8h às 22h em Brasília, desconto mínimo de 30%. O servidor alterna palavras-chave e alterna até 10 páginas de 12 resultados por termo. Uma oferta por ciclo, enviada aos grupos selecionados que ainda não receberam o produto. Reserva anterior ao envio evita repetição após erro ambíguo. Após falhas transitórias da Shopee ou buscas vazias, o robô pode usar ofertas da mesma conta, busca e desconto guardadas por até 30 minutos (10 minutos sem validade informada). Se não houver oferta elegível, tenta em dois minutos. Recusas por limite de API aguardam o intervalo configurado. Aceite da API não confirma entrega nem comissão. Respeite as regras dos grupos, da Shopee e do WhatsApp.

Piloto de uma réplica, até 20 grupos e 25 termos por conta. Sem recuperação de senha por e-mail. O cadastro inicia sessão e um login novo substitui a anterior. Use uma conta de teste para conferir a compatibilidade da API instalada. Banco e segredos no servidor, credenciais de integração cifradas com AES-256-GCM.

## Testes
Node 24, sem instalar dependências. Execute npm test para testar o handler em memória com SQLite temporário e APIs simuladas. O mock não é copiado para a imagem Docker.
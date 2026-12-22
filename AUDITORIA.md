# Auditoria — Agenda Escola Vitória (22/12/2026)

## Corrigido nesta auditoria
| # | Problema | Correção |
|---|----------|----------|
| 1 | Avisos nunca eram marcados como lidos (chamada ao banco não era enviada) | Corrigido; contagem "X/Y leram" da diretora passou a funcionar |
| 2 | Banco entrega no máx. 1000 linhas por consulta: em escola maior, agendas/mensagens sumiriam em silêncio | Paginação implementada; janela de dados reduzida para equipe (10 dias) |
| 3 | Permissões de tabela amplas demais (anon/authenticated com DELETE/TRUNCATE etc.) | Permissões mínimas por tabela; anon sem nenhum acesso |
| 4 | Horário da agenda e "visto" dependiam do aparelho (equipe podia forjar "visto" ou horário) | Gatilho no servidor: horário = servidor; "visto" só via ação do responsável; alterar conteúdo zera o "visto" |
| 5 | Datas absurdas aceitas (futuro / anos atrás) | Servidor recusa datas fora de [hoje-120 dias, amanhã] |
| 6 | Limite de tentativas usava cabeçalho falsificável (x-forwarded-for) | Usa cabeçalho da borda; adicionada trava global; limpeza automática da tabela |
| 7 | Sessão expirada deixava a tela travada | App volta ao login com aviso |
| 8 | Políticas lentas em escala / sem índices em chaves estrangeiras | Índices criados, políticas ajustadas |

## Testes executados (todos passaram)
- 30+ verificações de isolamento no banco (professora, auxiliar, responsável, diretora, anônimo).
- Fluxo completo no app: cadastro, agenda, "visto", mensagens, irmãos, avisos, lembrete, novo código, remover criança, sem internet, texto malicioso (XSS) exibido como texto.
- Login da diretora por e-mail/senha, uso único do código inicial.

## Pendências (ação do dono / decisão de negócio)
1. Plano Supabase Free: pausa por inatividade e sem backup diário -> usar Pro antes de vender.
2. Desligar cadastro aberto: Authentication > Sign In / Providers > "Allow new users to sign up" = OFF.
3. Multi-escola: hoje 1 escola por projeto. Para vender: um projeto por cliente OU multi-inquilino (escola_id em tudo).
4. LGPD: política de privacidade, termos, consentimento dos responsáveis, contrato com a escola (dados de crianças e saúde).
5. Hospedagem comercial: preferir Cloudflare Pages/Netlify com domínio próprio (GitHub Pages não é indicado para serviço comercial).
6. Guardar a chave de assinatura do APK em local seguro (sem ela não há atualização do app instalado).
7. Sem recuperação de senha da direção, sem notificações push, sem app na App Store.

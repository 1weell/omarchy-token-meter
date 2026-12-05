/* Bilingual layer (EN/PT-BR). Source UI is English; Portuguese legacy strings are mapped back to English.
   Works by translating DOM text/attributes in either direction, so it needs no per-render hooks. */
const PAIRS = [
  ["Owner Authentication Required", "Autenticação do proprietário necessária"],
  ["Unlock this dashboard with your local token. Run", "Desbloqueie este painel com seu token local. Execute"],
  ["Access token", "Token de acesso"], ["Unlock", "Desbloquear"], ["Lock Dashboard", "Bloquear painel"],
  ["Invalid token", "Token inválido"], ["Authentication failed", "Falha na autenticação"],
  ["Unable to reach the local dashboard service.", "Não foi possível acessar o serviço local do painel."],
  ["Show data table", "Mostrar tabela de dados"], ["Hide data table", "Ocultar tabela de dados"],
  ["Current period is still in progress; totals may be partial.", "O período atual ainda está em andamento; os totais podem ser parciais."],
  ["API-Equivalent Valuation vs. Included Subscriptions:", "Valor equivalente de API e assinaturas incluídas:"],
  ["Extrapolated from {n} active day(s)", "Extrapolado a partir de {n} dia(s) ativo(s)"],
  ["Projected monthly (30d, last 7d pace)", "Projeção mensal (30 dias, ritmo dos últimos 7 dias)"],
  ["Projected monthly (30d, period average)", "Projeção mensal (30 dias, média do período)"],
  ["Estimated API-equivalent input savings from cache:", "Economia estimada de entrada equivalente de API pelo cache:"],
  ["Route 30% of heavy-model tasks to Flash / Low-tier", "Rotear 30% das tarefas de modelos pesados para Flash / nível econômico"],
  ["Improve prompt cache reuse by +5% across coding sessions", "Aumentar reuso do cache de prompt em 5% nas sessões de código"],
  ["Estimated API-equivalent value; not actual balance consumption", "Valor equivalente de API estimado; não é consumo real do saldo"],
  ["Heuristic routing based on unverified reference indices, estimated API-equivalent cost and observed step errors; not measured task quality.", "Sugestão heurística baseada em índices de referência não verificados, custo equivalente de API estimado e erros observados; não mede qualidade das tarefas."],
  ["Error rate unavailable", "Taxa de erros indisponível"],
  ["per task", "por tarefa"],
  ["per success", "por sucesso"],
  ["Manually recorded task outcomes", "Resultados de tarefas registrados manualmente"],
  ["Optional observations supplied by you; not linked automatically to usage or accounts. Cost is an API-equivalent estimate.", "Observações opcionais informadas por você; não são vinculadas automaticamente ao consumo ou às contas. O custo é uma estimativa equivalente de API."],
  ["successful", "bem-sucedidas"],
  ["No matching manual observations", "Nenhuma observação manual correspondente"],
  ["Open day in timeline", "Abrir dia na linha do tempo"],
  ["Timed samples / daily totals", "Amostras temporais / totais diários"],
  ["Samples may cover only part of a period; when they exceed daily totals, the sources disagree.", "Amostras podem cobrir apenas parte do período; quando excedem os totais diários, as fontes divergem."],
  ["forecast unavailable", "previsão indisponível"],
  ["Daily cache share", "Participação diária de cache"],
  ["Cache read / (input + cache read); compare with the estimated cost trend below. Days without input are omitted.", "Leitura de cache / (entrada + leitura de cache); compare com a tendência de custo estimado abaixo. Dias sem entrada são omitidos."],
  ["Accounts and providers", "Contas e provedores"],
  ["Selected period; previous period shown only when comparison is enabled and windows match. Costs are API-equivalent estimates.", "Período selecionado; período anterior aparece apenas com comparação ativa e janelas equivalentes. Custos são estimativas equivalentes de API."],
  ["previous", "anterior"],
  ["No data for this period", "Sem dados neste período"],
  ["Data coverage and confidence", "Cobertura e confiança dos dados"],
  ["Token provenance may mix reported and estimated history; cost uses estimated API-equivalent rates.", "A origem dos tokens pode misturar histórico reportado e estimado; o custo usa tarifas equivalentes de API estimadas."],
  ["Tokens without model detail", "Tokens sem detalhe de modelo"],
  ["Latest token sample (all providers)", "Amostra de tokens mais recente (todos os provedores)"],
  ["Simulated cost / 200k tokens", "Custo simulado / 200 mil tokens"],
  ["Overview", "Visão geral"], ["Model Analytics", "Análise de modelos"], ["Agent Analytics", "Análise de agentes"],
  ["Cost Intelligence", "Inteligência de custos"], ["Quota Pace & Forecast", "Ritmo e previsão de cotas"],
  ["Usage Timeline", "Linha do tempo de uso"], ["Efficiency Insights", "Insights de eficiência"],
  ["Models", "Modelos"], ["Agents & Sessions", "Agentes e sessões"], ["Costs", "Custos"], ["Quotas", "Cotas"], ["Timeline", "Linha do tempo"], ["Insights", "Insights"],
  ["Auto 30s", "Auto 30s"], ["Compact", "Compacto"], ["Standard", "Padrão"], ["Compare", "Comparar"], ["Reset", "Limpar"], ["★ Presets", "★ Predefinições"],
  ["All", "Tudo"], ["All Providers", "Todos os provedores"], ["All Accounts", "Todas as contas"], ["All Models", "Todos os modelos"],
  ["Last sync", "Última sinc."], ["Updated: —", "Atualizado: —"], ["Connecting...", "Conectando..."],
  ["Loading telemetry from Omarchy Token Meter...", "Carregando telemetria do Omarchy Token Meter..."],
  ["Loading range...", "Carregando intervalo..."], ["Loading account, model & session composition...", "Carregando composição de conta, modelo e sessão..."],
  ["Account", "Conta"], ["Accounts", "Contas"], ["Provider", "Provedor"], ["Model", "Modelo"], ["Project", "Projeto"], ["Status", "Status"], ["Period", "Período"],
  ["Tokens", "Tokens"], ["Total", "Total"], ["Total Tokens", "Total de tokens"], ["Input", "Entrada"], ["Output", "Saída"], ["Input / Output", "Entrada / Saída"],
  ["Input Tokens", "Tokens de entrada"], ["Output Tokens", "Tokens de saída"], ["Cache Read", "Leitura de cache"], ["Cache Create", "Criação de cache"],
  ["Cache Creation", "Criação de cache"], ["Cache Hit", "Acerto de cache"], ["Cache Hit Rate", "Taxa de acerto de cache"], ["Cache Read Tokens", "Tokens de leitura de cache"],
  ["Cost", "Custo"], ["Cost / 1M", "Custo / 1M"], ["Cost / 1M Tokens", "Custo / 1M tokens"], ["Cost / Task", "Custo / tarefa"], ["Cost / Avg Task", "Custo / tarefa média"],
  ["Est. Cost", "Custo est."], ["Est. API Cost", "Custo API est."], ["Est. API-Equiv Cost", "Custo equiv. API est."], ["Current Est. Cost", "Custo est. atual"], ["Previous Est. Cost", "Custo est. anterior"],
  ["Avg Cost / 1M Tokens", "Custo médio / 1M tokens"], ["Cost Ledger", "Livro de custos"], ["Total API-Equivalent", "Total equivalente em API"],
  ["Daily Average", "Média diária"], ["Current Tokens", "Tokens atuais"], ["Previous Tokens", "Tokens anteriores"],
  ["Efficiency Score", "Pontuação de eficiência"], ["Intelligence Index", "Índice de inteligência"], ["Error Rate %", "Taxa de erro %"], ["Intelligence (AA)", "Inteligência (AA)"],
  ["Coding Index", "Índice de código"], ["Value", "Valor"], ["Value score", "Pontuação de valor"],
  ["Value Score (35% P · 25% Cota · 40% Qual)", "Pontuação de valor (35% P · 25% Cota · 40% Qual)"],
  ["Components (35/25/40)", "Componentes (35/25/40)"], ["Componentes (35/25/40)", "Componentes (35/25/40)"],
  ["Quota %", "Cota %"], ["Quota % / 1M", "Cota % / 1M"], ["Quota Burn / 1M Tokens", "Consumo de cota / 1M tokens"], ["Tokens / 1% Quota", "Tokens / 1% de cota"], ["Burn Rate (Tokens / 1%)", "Taxa de consumo (tokens / 1%)"],
  ["Quota Bucket", "Faixa de cota"], ["Live Subscription Quotas", "Cotas de assinatura ao vivo"], ["Click any quota card for burn-rate details", "Clique em um cartão de cota para ver o consumo"],
  ["Exhaustion ETA", "Previsão de esgotamento"], ["Resets In", "Reseta em"], ["Remaining", "Restante"], ["Used", "Usado"], ["Est. Remaining Tokens", "Tokens restantes est."],
  ["Quota & Usage Alerts", "Alertas de cota e uso"], ["All quotas and daily thresholds look healthy.", "Todas as cotas e limites diários estão saudáveis."],
  ["Recommended actions now", "Ações recomendadas agora"], ["Ações recomendadas agora", "Ações recomendadas agora"],
  ["Critical", "Crítico"], ["Warning", "Atenção"], ["Info", "Info"], ["ALERT", "ALERTA"], ["ACTIVE", "ATIVO"], ["Inactive", "Inativo"],
  ["Included", "Incluído"], ["Estimated", "Estimado"], ["Reported", "Reportado"], ["Saved", "Salvo"], ["Details", "Detalhes"], ["Diagnostics", "Diagnóstico"],
  ["Prepaid / Pay-as-you-go", "Pré-pago / pague pelo uso"], ["Direct API", "API direta"], ["Direct API balance consumption", "Consumo do saldo da API direta"],
  ["Covered by flat-rate quotas", "Coberto por cotas de plano fixo"], ["Distinguishing included quotas from prepaid API accounts", "Diferencia cotas incluídas de contas de API pré-pagas"],
  ["Cost by Provider & Billing Type", "Custo por provedor e tipo de cobrança"], ["Subscription / Quota Equiv.", "Equiv. assinatura / cota"],
  ["Daily API-Equivalent Cost Trend", "Tendência diária de custo equivalente em API"], ["Estimated spend trajectory across the selected period", "Trajetória de gasto estimada no período selecionado"],
  ["Recent Token Trend", "Tendência recente de tokens"], ["Daily token volume over the recent 14-day window", "Volume diário de tokens nos últimos 14 dias"],
  ["Top Cost Drivers by Model", "Principais geradores de custo por modelo"], ["Top Model & Provider", "Principal modelo e provedor"], ["Highest API-equivalent spend in period", "Maior gasto equivalente em API no período"],
  ["Token Distribution", "Distribuição de tokens"], ["Input, output, and cache breakdown", "Detalhe de entrada, saída e cache"],
  ["Run-Rate Projections", "Projeções de ritmo"], ["Current Monthly Projection", "Projeção mensal atual"], ["Projected Yearly (365d)", "Projeção anual (365d)"],
  ["What-If Optimization Simulator", "Simulador de otimização (e se...)"], ["Interactive Cost & Quota Simulator", "Simulador interativo de custo e cota"],
  ["Backend-Computed Scenarios", "Cenários calculados no backend"], ["No backend scenarios computed.", "Nenhum cenário calculado no backend."],
  ["Model-routing and cache-hit scenarios to reduce API-equivalent burn", "Cenários de roteamento de modelo e cache para reduzir o consumo equivalente em API"],
  ["Monthly After", "Mensal depois"], ["Monthly Savings", "Economia mensal"], ["Period Savings", "Economia no período"], ["Simulated Monthly Savings", "Economia mensal simulada"], ["Projected Monthly After", "Mensal projetado depois"],
  ["Total Simulated Tokens", "Total de tokens simulados"], ["Prompt Cache Savings", "Economia de cache de prompt"], ["Prompt Cache Hit", "Acerto do cache de prompt"],
  ["Boost prompt cache reuse rate", "Aumentar a taxa de reuso do cache de prompt"], ["Route heavy-model tasks to Flash / Eco tier", "Rotear tarefas de modelo pesado para Flash / Eco"],
  ["Avoided full-rate input billing", "Cobrança de entrada a preço cheio evitada"], ["Retail API value of consumed tokens", "Valor de varejo da API dos tokens consumidos"],
  ["Recommendation:", "Recomendação:"], ["Optimal", "Ideal"], ["Good value", "Bom valor"], ["Poor value", "Valor ruim"], ["Low Error Risk", "Baixo risco de erro"],
  ["Value score ≥ 70", "Pontuação de valor ≥ 70"], ["Value score 50–69", "Pontuação de valor 50–69"], ["Value score < 50", "Pontuação de valor < 50"],
  ["Cost vs. Efficiency Matrix", "Matriz custo vs. eficiência"], ["Y-Axis:", "Eixo Y:"], ["X-Scale:", "Escala X:"], ["Log", "Log"], ["Linear", "Linear"],
  ["Compare cost, intelligence index, error rate, and quota burn", "Compare custo, índice de inteligência, taxa de erro e consumo de cota"],
  ["Quality & Reliability (Benchmarks & Errors)", "Qualidade e confiabilidade (benchmarks e erros)"], ["Quality-per-Dollar", "Qualidade por dólar"], ["(ajustado por erro)", "(ajustado por erro)"],
  ["Qualidade ajustada", "Qualidade ajustada"], ["Adjusted quality", "Qualidade ajustada"],
  ["Side-by-Side Model Comparison", "Comparação lado a lado de modelos"], ["Side-by-Side Period Comparison", "Comparação lado a lado de períodos"], ["Select a model", "Selecione um modelo"],
  ["Model A", "Modelo A"], ["Model B", "Modelo B"], ["No models available to compare.", "Nenhum modelo disponível para comparar."], ["No model cost data.", "Sem dados de custo por modelo."], ["No provider cost data.", "Sem dados de custo por provedor."],
  ["Edit token profile & runs to compare models side-by-side", "Edite o perfil de tokens e execuções para comparar modelos lado a lado"],
  ["Agent Attribution Breakdown", "Detalhe de atribuição por agente"], ["Agent & Role", "Agente e papel"], ["Steps by Agent Role", "Etapas por papel de agente"], ["Total Agent Steps", "Total de etapas de agentes"],
  ["Total Sessions", "Total de sessões"], ["Attributed Sessions", "Sessões atribuídas"], ["Steps", "Etapas"], ["Runs", "Execuções"], ["Errors", "Erros"], ["Depth", "Profundidade"],
  ["Max Nesting Depth", "Profundidade máxima de aninhamento"], ["Multi-agent delegation depth", "Profundidade de delegação multiagente"], ["Subagent Children", "Subagentes filhos"],
  ["Session / Hierarchy", "Sessão / Hierarquia"], ["Conversation ID", "ID da conversa"], ["Parent ID", "ID do pai"], ["Last Active", "Última atividade"],
  ["Click any session to inspect transcript tokens, latency, compactions & children", "Clique em uma sessão para ver tokens, latência, compactações e filhos"],
  ["Click headers to sort · click any row for full telemetry drawer", "Clique nos cabeçalhos para ordenar · clique numa linha para ver a telemetria completa"],
  ["Workflow & Multi-Agent Routing Playbook", "Guia de fluxo de trabalho e roteamento multiagente"], ["No agent records.", "Sem registros de agentes."], ["No workspace records.", "Sem registros de workspace."], ["No transcript", "Sem transcrição"],
  ["Activity by Workspace / Project", "Atividade por workspace / projeto"], ["Workspace / Project", "Workspace / Projeto"], ["Top active repositories & directories", "Repositórios e diretórios mais ativos"],
  ["Transcript Telemetry", "Telemetria de transcrição"], ["Transcript Tokens", "Tokens de transcrição"], ["Transcript Error Rate", "Taxa de erro da transcrição"], ["Step Error Count", "Contagem de erros de etapas"], ["Step Error Rate", "Taxa de erro de etapas"],
  ["Usage attributed only when confirmed session IDs exist", "Uso atribuído apenas quando há IDs de sessão confirmados"],
  ["Data Export Center", "Central de exportação de dados"], ["Export CSV", "Exportar CSV"], ["Export JSON", "Exportar JSON"],
  ["Data Health & Collector Sync", "Saúde dos dados e sincronização do coletor"], ["Provider last sync, lag, recent failures, and sample-vs-daily divergences", "Última sinc. do provedor, atraso, falhas recentes e divergências amostra vs. diário"],
  ["No per-provider sync telemetry reported yet.", "Nenhuma telemetria de sincronização por provedor ainda."], ["Last Sync", "Última sinc."], ["Lag (s)", "Atraso (s)"], ["Samples / Snapshots", "Amostras / Snapshots"], ["Sync", "Sinc."],
  ["Telemetry Data Provenance", "Procedência dos dados de telemetria"], ["Explicit labeling of Reported vs Calculated vs Estimated vs Unavailable metrics", "Rotulagem explícita de métricas Reportadas, Calculadas, Estimadas e Indisponíveis"],
  ["Benchmark Provenance", "Procedência dos benchmarks"], ["Benchmark Provenance:", "Procedência dos benchmarks:"], ["Error Provenance", "Procedência dos erros"], ["Error Provenance:", "Procedência dos erros:"],
  ["Reported from conversation_summaries.db", "Reportado de conversation_summaries.db"], ["Generic", "Genérico"], ["Generic fallback rate", "Taxa genérica de fallback"], ["Generic fallback rate used", "Taxa genérica de fallback usada"],
  ["Generic fallback rate used for some models", "Taxa genérica de fallback usada em alguns modelos"], ["Unindexed / aggregate model row", "Linha de modelo agregada / sem índice"], ["Rate Table:", "Tabela de tarifas:"],
  ["Daily Reconciliation:", "Reconciliação diária:"], ["Peak window:", "Janela de pico:"], ["Timed samples:", "Amostras com horário:"], ["Matched Window", "Janela correspondente"], ["Unequal Window", "Janela desigual"], ["Window Notice:", "Aviso de janela:"],
  ["Histórico sem data", "Histórico sem data"], ["Undated history", "Histórico sem data"], ["Pre-dated / undated historical totals (excluded from time axis)", "Totais históricos sem data (fora do eixo de tempo)"],
  ["· Daily total:", "· Total diário:"], ["· Imported / Adjustment:", "· Importado / Ajuste:"], ["No prior", "Sem anterior"], ["no prior", "sem anterior"],
  ["Daily Model Usage Series", "Série diária de uso por modelo"], ["Top models over time — click legend items to toggle", "Principais modelos ao longo do tempo — clique na legenda para alternar"],
  ["No multi-day model series available.", "Nenhuma série de modelos de vários dias disponível."], ["No data points in this range.", "Sem pontos de dados neste intervalo."], ["No timeline buckets in this range.", "Sem intervalos na linha do tempo."],
  ["Switch period in topbar for hourly (Day), daily (Week/Month), or monthly (Year/All) buckets", "Mude o período na barra superior para ver por hora (Dia), por dia (Semana/Mês) ou por mês (Ano/Tudo)"],
  ["Stacked Bars", "Barras empilhadas"], ["Area", "Área"], ["Sem cache", "Sem cache"], ["No cache", "Sem cache"],
  ["Hour × Weekday Consumption Heatmap", "Mapa de calor de consumo hora × dia da semana"], ["Composition", "Composição"], ["Bucket composition unavailable.", "Composição indisponível."], ["No granular composition recorded for this bucket.", "Sem composição detalhada para este intervalo."],
  ["No automated insights generated for the current filter scope.", "Nenhum insight automático para o filtro atual."], ["No quota snapshots available.", "Sem snapshots de cota disponíveis."], ["No saved presets yet.", "Nenhuma predefinição salva ainda."],
  ["Save Current", "Salvar atual"], ["Delete preset", "Excluir predefinição"], ["Preset name...", "Nome da predefinição..."], ["Share", "Compartilhar"], ["Previous", "Anterior"], ["Prev", "Anterior"], ["Next", "Próximo"],
  ["Not logged", "Não registrado"], ["Is currently unavailable on this machine.", "está indisponível nesta máquina."], ["is currently unavailable on this machine.", "está indisponível nesta máquina."],
  ["Analytics modules", "Módulos de análise"], ["MODULES", "MÓDULOS"], ["Auto-refresh every 30 seconds", "Atualizar automaticamente a cada 30 segundos"], ["Close navigation", "Fechar navegação"], ["Open navigation", "Abrir navegação"],
  ["Close detail drawer", "Fechar painel de detalhes"], ["Compare against previous period", "Comparar com o período anterior"], ["Custom date range", "Intervalo de datas personalizado"], ["End date", "Data final"], ["Start date", "Data inicial"],
  ["Export filtered data as CSV", "Exportar dados filtrados em CSV"], ["Filter by account", "Filtrar por conta"], ["Filter by model", "Filtrar por modelo"], ["Filter by provider", "Filtrar por provedor"],
  ["Filter by title, agent, project...", "Filtrar por título, agente, projeto..."], ["Search model or provider...", "Buscar modelo ou provedor..."], ["Refresh now", "Atualizar agora"], ["Reset filters", "Limpar filtros"],
  ["Saved filter presets", "Filtros salvos"], ["Time period", "Período de tempo"], ["Toggle USD / BRL", "Alternar USD / BRL"], ["Toggle compact/standard density", "Alternar densidade compacta/padrão"],
  ["Toggle dark/light theme", "Alternar tema escuro/claro"], ["Toggle theme", "Alternar tema"], ["Denominator", "Denominador"],
  ["No attributed transcript.jsonl steps in period", "Sem etapas de transcript.jsonl atribuídas no período"], ["Anonymize accounts", "Anonimizar contas"],
  ["Privacy", "Privacidade"], ["🙈 Privacy", "🙈 Privacidade"],
  ["Pareto frontier (no one is both cheaper and better) · dimmed bubbles off the line = dominated", "fronteira de Pareto (ninguém é mais barato e melhor) · bolhas opacas fora da linha = dominadas"],
  ["Value = 35% price + 25% quota burn + 40% quality (AA IQ penalized by errors) · bubble = volume · top-left = best", "Valor = 35% preço + 25% gasto de cota + 40% qualidade (AA IQ penalizado por erros) · bolha = volume · topo-esquerda = melhor"],
  ["Top Cost", "Maior custo"], ["Top Model", "Principal modelo"], ["Est. Cost", "Custo est."],
  ["Show/hide account names (privacy)", "Mostrar/ocultar nomes de contas (privacidade)"], ["Download the largest chart on screen as PNG", "Baixar o maior gráfico da tela como PNG"],
  ["Hide cache read (≈95% of tokens) to see real input/output", "Esconde a leitura de cache (≈95% dos tokens) para ver entrada/saída reais"],
  ["Previous week has few days of data", "Semana anterior com poucos dias de dados"], ["click to show/hide", "clique para mostrar/ocultar"], ["⚠ partial baseline", "⚠ base parcial"],
  ["now", "agora"], ["exhausted", "esgotado"], ["no recent usage", "sem consumo recente"], ["Current vs previous week (by weekday)", "Semana atual vs anterior (por dia da semana)"],
  ["Quota burn pace", "Ritmo de consumo das cotas"], ["No quota snapshots in this range.", "Sem snapshots de cota neste intervalo."],
  ["No models with data for this axis/filter combination.", "Sem modelos com dados para esta combinação de eixos/filtro."],
  ["Quota %", "Cota %"], ["Quota / 1M", "Cota / 1M"], ["Cost", "Custo"], ["Cost / 1M", "Custo / 1M"], ["Cost / successful task", "Custo / tarefa OK"], ["Error/step", "Erro/etapa"],
  ["Show idle", "Mostrar ociosos"], ["Hide idle", "Ocultar ociosos"], ["Active windows now", "Janelas ativas agora"], ["Already renewed (stale data)", "Já renovadas (dado velho)"], ["Most critical now", "Mais crítica agora"],
  ["(stale)", "(antigo)"], ["👁 Visible", "👁 Visível"], ["Language", "Idioma"], ["Switch language (EN/PT)", "Trocar idioma (EN/PT)"],
  ["Pareto frontier (no one is both cheaper and better) · dimmed bubbles off the line = dominated", "fronteira de Pareto (ninguém é mais barato e melhor) · bolhas opacas fora da linha = dominadas"],
  ["100% in ~{t}", "100% em ~{t}"], ["renewed {x} ago · likely 0% now", "renovada há {x} · uso atual provável 0%"],
  ["last record {a} ago ({p}% before reset) · reset was {r}", "último registro há {a} ({p}% antes do reset) · reset foi {r}"],
  ["pace {p} · resets in {i} ({r})", "ritmo {p} · reseta em {i} ({r})"], ["no update for {x}", "sem atualização há {x}"],
  ["% used per window over time · dashed line = projection at current pace · 85% limit dotted", "% usado por janela ao longo do tempo · linha tracejada = projeção no ritmo atual · limite de 85% pontilhado"],
  ["how-to-read", "Como ler: cada cartão é uma janela de cota (ex.: 5 horas ou semanal). A curva mostra quanto dela foi usado; quando a hora do reset passa, a janela zera e o último valor registrado não representa mais o momento atual — esses cartões ficam esmaecidos e marcados como renovados. Horários no fuso local."],
  ["Next reset", "Próximo reset"], ["Best headroom", "Maior folga"], ["Smart Account Routing", "Roteamento inteligente de contas"],
  ["Which account should I use?", "Qual conta devo usar?"], ["Use first", "Use primeiro"], ["Avoid for now", "Evite por enquanto"],
  ["No account with confirmed headroom.", "Nenhuma conta com folga confirmada."], ["No confirmed low quotas.", "Nenhuma cota baixa confirmada."],
  ["Confirm quota", "Confirme a cota"], ["Sign in to these accounts to refresh expired or outdated quota readings.", "Entre nessas contas para atualizar cotas antigas ou já renovadas."],
  ["Unable to load account quota comparison.", "Não foi possível carregar a comparação de cotas das contas."],
  ["Quota history: last {n} hours", "Histórico de cotas: últimas {n} horas"],
  ["Today", "Hoje"], ["This Month", "Este mês"], ["This Year", "Este ano"], ["All Time", "Todo o histórico"],
  ["remaining", "restante"], ["~{n} tokens (est.)", "~{n} tokens (estimativa)"], ["Resets in {time}", "Renova em {time}"],
  ["Last seen {time} ago", "Última leitura há {time}"], ["Reset expected {time} ago", "Renovação esperada há {time}"], ["Reset unknown", "Renovação desconhecida"], ["used", "usado"],
  ["Sign in to refresh", "Login recomendado"],
  ["Quota update needed", "Atualização de cota necessária"],
  ["Reset expected; last reading remains visible until refreshed.", "Renovação esperada. A última leitura permanece visível até a atualização."],
  ["Upcoming resets", "Próximos resets"], ["Accounts & Available Models", "Contas e modelos disponíveis"],
  ["Plan / bucket models", "Modelos do plano / faixa"], ["Recently used", "Usados recentemente"],
  ["Search account, model, bucket...", "Buscar conta, modelo, faixa..."],
  ["5h", "5h"], ["Weekly", "Semanal"], ["Critical (≥75%)", "Crítico (≥75%)"], ["Will exhaust", "Vai esgotar"],
  ["Sort: % Used", "Ordenar: % usado"], ["Sort: Soonest reset", "Ordenar: Próximo reset"],
  ["Sort: Fastest burn", "Ordenar: Maior ritmo"], ["Sort: Soonest ETA", "Ordenar: Menor ETA"], ["Sort: Account", "Ordenar: Conta"],
  ["Group by account", "Agrupar por conta"], ["Copy summary", "Copiar resumo"], ["✓ Copied", "✓ Copiado"],
  ["⚠ Exhausts before reset", "⚠ Esgota antes do reset"], ["Safe:", "Seguro:"], ["Actual:", "Atual:"],
  ["Window elapsed", "Janela decorrida"], ["Quota used", "Cota usada"], ["Peak", "Pico"],
  ["Filter dashboard to this account", "Filtrar painel para esta conta"], ["Covered models", "Modelos cobertos"],
  ["No accounts match this filter.", "Nenhuma conta corresponde ao filtro."], ["Collapse", "Recolher"], ["Expand", "Expandir"],
  ["headroom", "folga"], ["resets in window", "resets na janela"],
  ["Models shown reflect the last collected snapshot for this account (sign in to refresh)", "Os modelos exibidos refletem o último snapshot coletado desta conta (faça login para atualizar)"],
  ["Available tokens by bucket", "Tokens disponíveis por faixa"],
  ["Est. Bucket Capacity (100%)", "Capacidade est. da faixa (100%)"],
  ["avail", "disp."],
  ["no tok est.", "sem est. tok"],
  ["Est. API-Equiv Budget", "Orçamento equiv. API est."],
  ["Token equivalence by model tier", "Equivalência em tokens por tier de modelo"],
  ["Based on remaining API-equivalent budget (blended cache/IO)", "Com base no orçamento equiv. API restante (média com cache/IO)"],
  ["Unknown", "Desconhecido"], ["Quota cost estimates", "Estimativas de custo da cota"],
  ["Estimated API-equivalent capacity", "Capacidade equivalente de API estimada"], ["Observed quota usage", "Uso de cota observado"],
  ["Reported capacity", "Capacidade reportada"], ["Reported USD unavailable", "USD reportado indisponível"], ["Last sample", "Última amostra"], ["windows", "janelas"], ["Windows", "Janelas"],
  ["No estimate data for this window", "Sem estimativa para esta janela"], ["No configured accounts", "Nenhuma conta configurada"],
  ["Historical weekly comparison", "Comparação histórica semanal"], ["No weekly history available", "Sem histórico semanal disponível"],
  ["Week", "Semana"], ["Tier", "Tier"], ["Historical tier", "Tier histórico"], ["Bucket", "Faixa"], ["Window", "Janela"], ["Quota burn", "Consumo de cota"], ["Change", "Variação"], ["Legacy", "Legado"],
  ["Estimates use locally sampled API-equivalent cost divided by quota burned. Workload affects estimates; compare only matching pricing, bucket, tier, and similar workload.", "Estimativas usam custo local amostrado equivalente à API dividido pela cota consumida. A carga afeta os valores; compare apenas preços, faixas e tiers iguais, com cargas semelhantes."],
  ["Estimated values are local API-equivalent estimates; reported capacity is provider-reported data.", "Valores estimados são equivalentes locais de API; capacidade reportada vem do provedor."],
  ["equiv.", "equiv."],
];

/* Regex rules for strings with dynamic parts: [regexMatchingEnglish, ptTemplate]; reverse via [regexMatchingPt, enTemplate]. */
const RULES_EN_PT = [
  [/^Last sync: (.*)$/, "Última sinc.: $1"], [/^Updated: (.*)$/, "Atualizado: $1"], [/^(.*) tracked$/, "$1 monitoradas"],
  [/^([+-]?[\d.,]+%) vs prev$/, "$1 vs anterior"], [/^100% in ~(.*)$/, "100% em ~$1"],
  [/^renewed (.*) ago · likely 0% now$/, "renovada há $1 · uso atual provável 0%"],
  [/^last record (.*) ago \((.*) before reset\) · reset was (.*)$/, "último registro há $1 ($2 antes do reset) · reset foi $3"],
  [/^pace (.*) · resets in (.*) \((.*)\)$/, "ritmo $1 · reseta em $2 ($3)"], [/^· no update for (.*)$/, "· sem atualização há $1"],
  [/^no update for (.*)$/, "sem atualização há $1"], [/^no recent usage$/, "sem consumo recente"],
];
const PT_TO_EN_RULES = [
  [/^Última sinc\.: (.*)$/, "Last sync: $1"], [/^Atualizado: (.*)$/, "Updated: $1"],
  [/^(.*) monitoradas$/, "$1 tracked"], [/^([+-]?[\d.,]+%) vs anterior$/, "$1 vs prev"],
];

const en2pt = new Map(), pt2en = new Map();
for (const [en, pt] of PAIRS) { if (!en2pt.has(en)) en2pt.set(en, pt); if (!pt2en.has(pt)) pt2en.set(pt, en); }

export let lang = (() => {
  try { const s = localStorage.getItem("omLang"); if (s === "pt" || s === "en") return s; } catch {}
  return (navigator.language || "en").toLowerCase().startsWith("pt") ? "pt" : "en";
})();
export const locale = () => (lang === "pt" ? "pt-BR" : "en-US");

function applyRules(core) {
  if (lang === "pt") { for (const [re, tpl] of RULES_EN_PT) if (re.test(core)) return core.replace(re, tpl); }
  else { for (const [re, tpl] of PT_TO_EN_RULES) if (re.test(core)) return core.replace(re, tpl); }
  return null;
}
export function tr(s) {
  if (!s) return s;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  const core = m[2];
  if (!core) return s;
  const hit = (lang === "pt" ? en2pt : pt2en).get(core);
  const out = hit !== undefined ? hit : applyRules(core);
  return out == null ? s : m[1] + out + m[3];
}
/* T("English with {vars}", {vars}) for strings composed in JS */
const EN_LONG = { "how-to-read": "How to read: each card is a quota window (e.g. 5-hour or weekly). The curve shows how much of it was used; once the reset time passes, the window zeroes and the last recorded value no longer represents the current moment — those cards are dimmed and marked as renewed. Times are in your local timezone." };
export function T(en, vars = {}) {
  let s = lang === "pt" ? (en2pt.get(en) ?? en) : (EN_LONG[en] ?? en);
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ""));
}

const ATTRS = ["title", "placeholder", "aria-label"];
function walk(root) {
  if (root.nodeType === 3) { const v = tr(root.nodeValue); if (v !== root.nodeValue) root.nodeValue = v; return; }
  if (root.nodeType !== 1) return;
  if (/^(SCRIPT|STYLE)$/i.test(root.tagName)) return;
  for (const a of ATTRS) { if (root.hasAttribute && root.hasAttribute(a)) { const v = tr(root.getAttribute(a)); if (v !== root.getAttribute(a)) root.setAttribute(a, v); } }
  for (const c of root.childNodes) walk(c);
}
let observer = null;
export function startI18n() {
  document.documentElement.lang = lang === "pt" ? "pt-BR" : "en";
  walk(document.body);
  observer?.disconnect();
  observer = new MutationObserver((muts) => {
    observer.disconnect();
    for (const m of muts) {
      if (m.type === "characterData") walk(m.target);
      else if (m.type === "attributes") walk(m.target);
      else m.addedNodes.forEach((n) => walk(n));
    }
    observer.observe(document.body, OPTS);
  });
  observer.observe(document.body, OPTS);
}
const OPTS = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS };
export function setLang(l) {
  lang = l;
  try { localStorage.setItem("omLang", l); } catch {}
  startI18n();
}

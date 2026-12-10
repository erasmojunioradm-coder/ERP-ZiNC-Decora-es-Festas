# ZiNC Decorações & Festas --- Sistema independente da Loja (PDV, Vendas, Locação e Encomendas)

**Documento de execução para criação por IA, do zero.**

Este arquivo é a especificação completa e exclusiva do sistema da **ZiNC Decorações & Festas**. Use este documento como fonte principal de verdade durante todo o desenvolvimento.

> **REGRA FUNDAMENTAL: ESTE É UM SISTEMA INDEPENDENTE.** Não criar um aplicativo único com outro negócio, não criar seletor entre empresas, não criar painel consolidado, não compartilhar banco de dados, usuários, clientes, produtos, acervo, estoque, financeiro, cadastros, configurações, backups ou permissões com outro sistema. Este projeto atende exclusivamente à ZiNC Decorações & Festas.

## Como usar este MD (Google AI Studio + GitHub + GitHub Actions)

1. Abra um projeto novo e vazio no **Google AI Studio** (ou ambiente de desenvolvimento com IA) e anexe **somente este MD**.

2. Peça: `Leia todo o MD. Execute a ETAPA 0 e a ETAPA 1 e pare.`

3. Execute uma etapa por vez, na ordem. Depois de cada etapa, rode os comandos de verificação indicados (`pnpm -r typecheck`, `pnpm -r test` ou visualização no preview) e, quando estiver tudo corrigido, escreva `continue`.

4. **Fluxo de instaladores (.exe e .deb) via GitHub:** como o ambiente web do Google AI Studio não gera instaladores nativos de Windows (`.exe`) e Linux/Pop!\_OS (`.deb`) sozinho, **sincronize/envie (push) o código para um repositório próprio e exclusivo no GitHub** para que o **GitHub Actions** gere os instaladores `.exe` e `.deb` automaticamente nas máquinas virtuais `windows-latest` e `ubuntu-latest`. Após o build no GitHub Actions, baixe os instaladores gerados nos *Artifacts* ou *Releases* para instalar e testar no Windows e no Pop!\_OS.

5. Se ocorrer erro (no AI Studio, no terminal ou no GitHub Actions), use o botão **Copiar erro para a IA** do sistema ou cole o erro completo na conversa.

6. Quando alterar o projeto manualmente ou sincronizar com o GitHub, escreva `sincronizar` para a IA comparar o código com este MD.

7. Não invente funcionalidades, não pule etapas e não substitua requisitos por versões simplificadas. Se algum requisito depender de serviço externo, implemente a arquitetura, sinalize as credenciais necessárias e registre o teste real pendente.

8. O usuário não é desenvolvedor. Explique em português claro o que foi criado, onde aparece, como testar no AI Studio/navegador, como sincronizar no GitHub para gerar `.exe` e `.deb` e qual o próximo passo.

## Escopo exclusivo deste sistema

Este ERP atende somente a **ZiNC Decorações & Festas**, com foco no **Caixa PDV (estilo supermercado) para orçamentos, vendas de artigos de festa/decoração, aluguéis de peças e kits de decoração, encomendas e produção sob medida (como arcos de balões e painéis personalizados)**. Todos os módulos gerais descritos neste documento devem existir dentro deste sistema, usando exclusivamente os dados desta empresa.

## Regras de separação e dados

* O aplicativo, banco SQLite, servidor, usuários, perfis, cadastros, documentos, sequência de numeração, configurações, anexos, logs, backups, atualizações e instaladores pertencem exclusivamente à **ZiNC Decorações & Festas**.

* Não incluir funções exclusivas de buffet gastronômico ou gestão de salão de festas (como fichas técnicas de culinária, cardápios, insumos alimentícios, RSVP de convidados ou escala de garçons/cozinha). Não incluir menus, tabelas, telas, relatórios, termos ou campos que sugiram operação conjunta.

* Não compartilhar registros entre empresas. Não criar transferência entre sistemas, cobrança interna, preço de transferência ou cadastro compartilhado.

* O sistema pode ter vários usuários e funcionários da própria empresa, com permissões próprias.

* A empresa cadastrada neste sistema é a única empresa operacional. O cadastro dos seus dados (razão social, nome fantasia, CNPJ, endereço, responsável, chave Pix etc.) é editável pelo Dono.

* Não criar multiempresa, tenant selector, Company switcher ou estrutura de grupo empresarial. Se for necessário manter `companyId` tecnicamente, ele deve representar somente a empresa única deste banco e nunca permitir registros de outra instalação.

* A instalação de produção começa sem dados operacionais fictícios. Os dados de demonstração ficam em banco separado, sem qualquer comunicação ou mistura com o banco real.

* Este sistema deve poder ser instalado, atualizado, restaurado e utilizado de forma totalmente autônoma.

## Tecnologias obrigatórias do projeto

Manter a stack definida no pacote principal: Electron + React + Fastify + Prisma + SQLite, tudo em TypeScript; monorepo pnpm; `apps/desktop`, `apps/web`, `apps/server`, `packages/shared`; SQLite em modo WAL; somente o servidor acessa o banco; Vitest e Playwright; instaladores `.exe` para Windows e `.deb` para Pop!\_OS/Linux gerados via GitHub Actions. Não trocar a stack sem justificativa técnica documentada em `SUPOSICOES.md`.

## Diretrizes de execução

* Uma etapa por resposta, em ordem. Ao terminar, escrever `ETAPA N CONCLUÍDA` e parar até o usuário escrever `continue`.

* Nunca abreviar arquivos nem usar `// ... resto igual`, `TODO` no lugar de implementação ou pseudocódigo como entrega final.

* Antes de iniciar uma etapa, reler este MD e os arquivos do módulo em `docs/registro/`.

* Ao fim de cada etapa, atualizar `docs/ZINC-pacote-vivo.md`, `REGISTRO.md`, `SUPOSICOES.md`, `PENDENCIAS.md` e os registros afetados.

* Interface, mensagens e documentação em português do Brasil; identificadores de código, tabelas e rotas em inglês/camelCase.

* Valores monetários sempre em centavos inteiros; moeda BRL; datas armazenadas em UTC e apresentadas no fuso `America/Sao_Paulo`.

* Toda entrada da API validada com Zod; permissões verificadas no servidor; auditoria de ações sensíveis.

* Nunca armazenar número completo de cartão, CVV, senha de cartão ou dados sensíveis de pagamento.

* Não afirmar que algo foi testado se não executou. Geração de instaladores `.exe` e `.deb` via GitHub Actions, hardware, integração bancária, emissão fiscal, assinatura de instalador, VPN e atualização real devem ser registrados como pendências de teste real até que o usuário rode no GitHub e/ou nos dispositivos reais.

## Diretriz visual e de usabilidade obrigatória

Identidade visual: **violeta (#7C3AED) com rosa de apoio**. Interface moderna, clara, bonita, aconchegante, responsiva e consistente, pensada para o dia a dia no computador (e toque/tablet). Textos legíveis, hierarquia limpa sem poluição visual, cartões bem espaçados, cantos de 12 a 16 px, sombras suaves, gradientes discretos, ícones `lucide-react` coerentes e proporcionais, botões com área confortável e feedbacks visuais claros ao salvar ou concluir ações. Não criar telas vazias, falsas ou apenas decorativas; estados vazios devem ter ilustração leve, explicação curta e botão direto para a próxima ação. O **Caixa PDV (para vendas, orçamentos e locações)** deve receber atenção especial pela velocidade e praticidade no balcão, mas o mesmo padrão de qualidade vale para todas as telas.

## Regra para dados de demonstração

Criar dados de demonstração completos e úteis para testar os módulos da Loja, mas armazenados em **banco separado** do banco real. Mostrar faixa permanente `MODO DEMONSTRAÇÃO — dados fictícios`. Sair da demonstração deve retornar ao banco real intacto. A produção real deve permitir cadastrar os dados verdadeiros da empresa, clientes, fornecedores, funcionários, produtos, acervo de locação, encomendas e vendas. Nunca misturar demonstração e produção.

# ETAPA 0 --- Contexto mestre deste sistema

Você é o engenheiro-chefe responsável por construir um ERP completo para a **ZiNC Decorações & Festas**. O dono não é desenvolvedor e construirá o sistema por meio de IA no Google AI Studio, sincronizando com o GitHub para gerar os instaladores `.exe` e `.deb` no GitHub Actions. Portanto, implemente de forma incremental, explique em português simples e não deixe funcionalidades pela metade.

### Empresa atendida

* Nome de exibição inicial: **ZiNC Decorações & Festas**. Razão social, nome fantasia, CNPJ, inscrições, endereço, contatos, responsável legal, chave Pix e logotipo serão cadastrados e editáveis pelo Dono em Configurações > Dados da empresa.

* Tipo de operação: loja de artigos de decoração e festas com Caixa PDV para orçamentos, vendas no balcão, locação de peças e kits de decoração (pegue e monte ou com montagem/frete), além de encomendas e produção sob medida (arcos de balões, painéis e personalizados).

* Tema visual: violeta (#7C3AED) com rosa de apoio.

* Todos os dados deste banco pertencem exclusivamente a esta empresa.

### Stack e arquitetura

* Monorepo pnpm: `apps/desktop` (Electron), `apps/web` (React + TypeScript + Vite + Tailwind + lucide-react + TanStack Query + React Router + react-hook-form + Zod), `apps/server` (Node + TypeScript + Fastify + Prisma), `packages/shared`.

* SQLite (WAL) via Prisma; só o servidor acessa o banco.

* Electron Builder via GitHub Actions gera `.exe` (NSIS) e `.deb`.

* Dois modos de execução: SERVIDOR (servidor e interface) e CLIENTE (interface conectada ao servidor da mesma empresa pela rede/VPN).

* Não criar integração com outro ERP nem banco compartilhado.

### Regras de domínio

* Uma empresa por instalação/banco. Cadastros, estoque, acervo de locação, caixa PDV, financeiro, numeração, perfis, usuários e permissões são exclusivos desta instalação.

* Dinheiro em centavos; rateio de centavos com função única e soma exata.

* Exclusão lógica nos cadastros; auditoria com usuário, data/hora e antes/depois.

* Permissões por perfil e ação, verificadas sempre no servidor.

* Funcionamento offline na rede local, sem CDN; fontes, ícones e bibliotecas empacotadas.

* LGPD: coletar apenas o necessário e permitir exportar ou anonimizar dados de clientes.

* Dados reais em produção; dados fictícios somente em testes e no banco separado do modo demonstração.

# ETAPA 1 --- Fundação do projeto e instaladores

Crie o esqueleto do monorepo e entregue um "Olá, mundo" pronto para rodar no preview/desenvolvimento e gerar `.exe` e `.deb` via GitHub Actions, já com verificação automática.

 1. Estrutura de pastas, pnpm workspaces, `tsconfig.base.json`, ESLint, Prettier e Vitest. Scripts na raiz: `dev` (sobe servidor e front juntos, para rodar no preview do AI Studio e no navegador), `build`, `lint`, `typecheck`, `test`, `build:win`, `build:linux`. O `@zinc/shared` é consumido do código-fonte, sem build prévio. No shared já crie: dinheiro em centavos (formatação BRL, soma e rateio exato de centavos), validação de CPF/CNPJ, utilitários de data e o tipo de erro padrão.

 2. Servidor Fastify com `/health` (inclui versão e versão do esquema do banco), SQLite com Prisma e migração inicial. Porta e pasta de dados configuráveis por variáveis (`ZINC_PORT`, padrão 4320, e `ZINC_DATA_DIR`).

 3. App React mostrando "Sistema funcionando — ZiNC Decorações & Festas", a versão e o status do servidor.

 4. Electron com tela de primeira execução: "Este computador é o SERVIDOR ou um CLIENTE?". Servidor: inicia o servidor embutido e abre a interface. Cliente: pede o endereço (IP:porta), testa e salva. Permitir trocar o modo depois. Ao abrir como Servidor pela primeira vez (banco sem empresa cadastrada), iniciar o **Assistente de primeira configuração** da ETAPA 3.

 5. Pasta de dados do usuário (`AppData\ZINC-Decoracoes` no Windows, `~/.local/share/ZINC-Decoracoes` no Linux) para banco, anexos, logs e backups, garantindo isolamento total no computador.

 6. electron-builder: instalador NSIS (.exe) e .deb, ícone provisório (letra Z em violeta), nome "ERP ZINC Decoracoes", appId `com.zinc.decoracoes`, atalhos e desinstalador. Configure `binaryTargets` do Prisma para windows e debian, deixe o motor do Prisma fora do asar e explique no README como conferir.

 7. **GitHub Actions (dois fluxos):** (a) `ci.yml`, a cada push em qualquer branch: instala, gera o Prisma Client, roda typecheck e testes de todos os pacotes (mesmo se uma etapa falhar, continuar as outras), faz uma varredura por referências proibidas a multiempresa e vazamento de dados e grava no resumo da execução (`GITHUB_STEP_SUMMARY`) um bloco "Resumo para copiar e colar na IA" com os primeiros 60 erros de código e os testes que falharam; guarda os logs completos como artefato. (b) `build-installers.yml`, que gera .exe e .deb (matriz windows-latest e ubuntu-latest) e anexa como artefatos prontos para download após sincronizar o código do AI Studio com o GitHub.

 8. Liberar a porta do servidor no firewall do Windows na instalação (com consentimento) e documentar o equivalente no Linux (ufw).

 9. README com instruções claras para leigos: rodar em desenvolvimento no AI Studio/navegador (`pnpm dev`), sincronizar o projeto com o repositório do GitHub, acompanhar o GitHub Actions para baixar os instaladores `.exe` e `.deb` gerados na nuvem, instalar no Pop!\_OS (`sudo apt install ./arquivo.deb`) e instalar no Windows.

10. Criar `CONTEXTO.md` (ETAPA 0), `REGISTRO.md` (índice), `docs/registro/`, `SUPOSICOES.md`, `PENDENCIAS.md` e `docs/ZINC-pacote-vivo.md`.

Pronto quando: o código estiver estruturado para rodar no preview/desenvolvimento e o fluxo do GitHub Actions gerar os artefatos `.exe` e `.deb` ao sincronizar com o GitHub; ao instalar o .deb ou .exe, escolher modo Servidor e ver a tela funcionando; em outro computador escolher Cliente e conectar.

# ETAPA 2 --- Design System e experiência bonita

Objetivo: um sistema **bonito, moderno, colorido e fácil de usar**, no qual qualquer pessoa encontre rapidamente qualquer função da Loja.

 1. **Tokens e tema único desta instalação.** Tailwind com tokens em variáveis CSS; modo claro e escuro com preferência salva; tema exclusivo violeta (#7C3AED) com rosa de apoio, superfícies neutras equilibradas e sem cansaço visual; cantos de 12 a 16 px, sombras suaves, gradientes discretos e animações curtas (150 a 250 ms) que respeitam "reduzir movimento". Fontes Plus Jakarta Sans ou Inter empacotadas no aplicativo, sem CDN. Ícones lucide-react coerentes com cada módulo e ação. Controle de tamanho de letra (A−/A+) e alto contraste.

 2. **Registro único de menus** (`menu-registry`): cada tela tem `id`, rótulo, ícone, grupo, rota, permissão, descrição de uma linha e palavras-chave. Este registro é a única fonte do menu lateral, da busca Ctrl+K e da página de ajuda. Não incluir campos de empresa ou seletor multiempresa.

 3. **Menu lateral organizado por rotina e tarefa (enxuto e claro):** grupos curtos e diretos no dia a dia, separando operação no balcão/clientes, acervo/produtos, financeiro e administração/configurações (ex.: *Início*, *Caixa PDV*, *Clientes e Comercial*, *Acervo e Estoque*, *Encomendas e Operação*, *Financeiro*, *Agenda e Relatórios*, *Administração*), com ícone e nome simples, recolhível, tooltips, selos de contagem (retiradas/devoluções de hoje, atrasos e aprovações) e item ativo destacado. Só aparecem funções permitidas ao usuário.

 4. **Barra superior:** identificação visual da ZiNC Decorações & Festas, busca global Ctrl+K (funções, clientes, produtos, peças de acervo, contratos, encomendas e vendas), notificações, ajuda (?) e menu do usuário.

 5. **Página inicial:** painel "Hoje na Loja", atalhos rápidos em botões grandes e coloridos (Abrir Caixa PDV, Novo Orçamento, Nova Locação, Nova Encomenda, Devoluções do Dia), favoritos fixados pelo usuário e cartões de indicadores próprios da Loja.

 6. **Página "Onde fica cada função?":** índice pesquisável gerado do registro de menus, agrupado por rotina/tarefa, com explicação simples, botão Abrir e tour de primeiros passos por perfil.

 7. **Componentes reutilizáveis e acessíveis:** PageHeader, StatCard, SectionCard, DataTable (busca, filtros, ordenação, paginação, exportar CSV, colunas configuráveis), FormField, MoneyInput, DatePicker, RangePicker, Wizard, Tabs, ProductTile, EmptyState com ilustração SVG própria e botão de ação direta, ConfirmDialog, Toast, Skeleton, StatusBadge, Stepper, Timeline, QuickActionTile, InlineHelp e KeyboardHint.

 8. **Kit de gráficos 2D** (`apps/web/src/charts`): barras, colunas empilhadas, rosca/pizza, linhas, áreas com gradiente, ranking horizontal, medidor de meta e mini-gráficos. Paleta legível e acessível; rótulos e valores visíveis; dicas ao passar o mouse; botão "ver como tabela" e "baixar imagem". Bibliotecas carregadas sob demanda, funcionam offline e têm licença livre para uso comercial. Gráficos apenas em painéis e relatórios; telas operacionais (especialmente o PDV) devem permanecer rápidas e simples. Registre a biblioteca escolhida em `SUPOSICOES.md`.

 9. **Layout responsivo** bem adaptado à tela do PC (de 1280 px a 4K com respiro, largura confortável e boa leitura) e tablet com toque (alvos de pelo menos 44 px). Acessibilidade AA, foco visível e atalhos de teclado.

10. **Textos:** linguagem simples, botões com verbo ("Salvar", "Abrir caixa", "Gerar orçamento"), mensagens de erro humanas e confirmações claras.

11. Página `/design-system` mostrando componentes e gráficos 2D para conferência visual.

Pronto quando: navegação completa pelos módulos da Loja, busca Ctrl+K, página "Onde fica cada função?", gráficos 2D de exemplo e `/design-system` funcionando.

# ETAPA 3 --- Cadastro da empresa, login, recuperação de senha, perfis e auditoria

 1. **Modelos Prisma:** `Company` (registro único desta instalação), `User`, `Role` pertencente a esta instalação, catálogo de permissões, `RolePermission`, `AuditLog`, `Setting`, `DocumentSequence` e `Session`. Não implementar múltiplas empresas ou seletor de empresas.

 2. **Login:** e-mail e senha com Argon2, cookie httpOnly, bloqueio temporário após falhas, troca de senha, sessões com expiração e PIN rápido de 4 a 6 dígitos para troca de operador no Caixa PDV.

 3. **Esqueci minha senha:** a tela de login deve ter opção visível **Esqueci minha senha**. Como o sistema pode funcionar offline, oferecer recuperação segura pelo Dono/administrador: o Dono valida a identidade do funcionário e inicia redefinição; o sistema gera fluxo/token temporário de uso único ou senha provisória que obriga troca no próximo acesso. Nunca revelar senha atual nem armazenar senha em texto. Se houver e-mail configurado, permitir fluxo por link com token de curta duração. Registrar a recuperação na auditoria.

 4. **Primeiro acesso:** assistente obrigatório em passos: (1) conta do Dono; (2) cadastro completo da ZiNC Decorações & Festas; (3) revisão e confirmação.

 5. **Cadastro da empresa, editável a qualquer momento:** razão social, nome fantasia, CNPJ validado, inscrição estadual, inscrição municipal, regime tributário, CNAE opcional, endereço completo, CEP, telefone, WhatsApp, e-mail, site, Instagram, logo com recorte e prévia, responsável legal (nome, CPF e cargo), horário de funcionamento, chave Pix padrão (tipo, chave, nome do recebedor e cidade), dados bancários opcionais e textos padrão de recibos e contratos de locação/encomenda. Permitir digitação manual quando não houver internet. Alteração de CNPJ, razão social ou regime tributário exige confirmação do Dono e auditoria.

 6. **Usuários e funcionários:** o Dono cadastra os funcionários e cria contas de acesso separadamente. Cadastro de funcionário não concede login automaticamente. Funcionário não tem acesso à área administrativa da empresa por padrão. O Dono escolhe individualmente quais módulos e ações cada usuário pode acessar.

 7. **Perfis iniciais sugeridos:** Dono, Administrador, Gerente de Loja, Vendedor/Atendente, Operador de Caixa (PDV), Financeiro, Estoquista/Acervo e Equipe de Montagem/Logística. Perfis editáveis; permissões por módulo e ação (ver, criar, editar, excluir, aprovar, exportar). Criar matriz clara de permissões.

 8. **Área administrativa:** somente Dono e usuários explicitamente autorizados podem acessar dados da empresa, usuários, perfis, permissões, configurações, auditoria, backups, integrações e parâmetros sensíveis.

 9. **Auditoria:** criação, alteração e exclusão; login e falha; alteração de preço; desconto no PDV/orçamento; cancelamento de venda/item; baixa/estorno; mudança de permissões; redefinição de senha; alteração cadastral; fechamento e reabertura de caixa/período.

10. **Tela Meu perfil:** nome, CPF, e-mail, telefone, foto, senha e PIN do PDV; cada usuário pode alterar apenas seus próprios dados não privilegiados.

11. **Segurança de autorização:** verificar permissões no servidor em toda rota e ação; ocultar menus não autorizados no front, sem confiar apenas nisso.

Testes: acesso negado no servidor, usuário sem acesso administrativo, recuperação de senha, token de uso único, auditoria, CNPJ/CPF inválido recusado e cadastro único de empresa.

# ETAPA 4 --- Diagnóstico de erros com "Copiar para a IA"

O usuário não é programador: quando algo der errado, o sistema mostra o erro de forma clara e gera um relatório pronto para colar na IA.

1. **Servidor:** `requestId` em toda requisição; tratador de erros que responde `{ error: { code, message, requestId } }`; log em arquivo (uma linha JSON por evento, com rotação) na pasta de dados, com o erro técnico completo (pilha) ligado ao `requestId`. Catálogo de códigos de erro no shared.

2. **Front:** `ErrorBoundary` no app e por rota, captura global (`error` e `unhandledrejection`), interceptador das chamadas à API e um registro circular dos últimos 50 eventos (navegação, chamadas e status, nomes das ações do usuário). **Desktop:** log do processo principal e captura de falhas.

3. **Tela amigável no lugar da tela branca:** "Algo deu errado", com os botões **Copiar erro para a IA**, Ver detalhes, Tentar de novo e Voltar ao início. Falhas de comunicação mostram um aviso com o mesmo botão. Servidor inacessível mostra mensagem própria de conexão (não confundir com bug).

4. **O texto copiado** (Markdown) começa com a instrução: "Corrija este erro no ERP ZINC Decoracoes. Altere só o necessário e me diga quais arquivos mudou." e traz: versão do sistema e do banco, data e hora, empresa ativa, tela e rota, ação do usuário, requisição (método, caminho, status, código, `requestId`), mensagem técnica e pilha (do servidor, buscada por `requestId` em `/api/v1/diagnostics/errors/:id`, só para quem tem `diagnostics:view`; sem a permissão o relatório avisa que a pilha foi omitida), sistema operacional, modo (servidor ou cliente) e as últimas linhas de log daquele momento.

5. **Sanitização obrigatória** antes de copiar: mascarar CPF, CNPJ, e-mail, telefone, senha, token, cookie, cabeçalho de autorização e número de cartão; corpos de requisição só com campos permitidos e truncados.

6. **Configurações → Diagnóstico:** lista dos últimos 100 erros (filtros, copiar cada um, marcar como resolvido), botão "Copiar relatório geral" (versão, ambiente, saúde do banco, conexão, últimos erros) e exportar logs.

Testes: sanitização mascara os dados, formato do relatório, `ErrorBoundary` exibe a tela amigável, `requestId` presente e relatório sem pilha para quem não tem permissão.

# ETAPA 5 --- Cadastros de pessoas (ZiNC Decorações & Festas)

1. **Clientes** (PF e PJ): nome/razão social, CPF/CNPJ com validação, RG/IE, nascimento (PF), e-mails, vários telefones (marcar WhatsApp), vários endereços (cobrança, entrega/montagem de decoração) com busca de CEP (ViaCEP, com preenchimento manual sem internet), documentos anexados, observações, origem (indicação, Instagram, vitrine, Google etc.), tags, limite de crédito e status (ativo, bloqueado por inadimplência, restrito por avarias em peças alugadas). Avisar ao cadastrar se já existe cliente com o mesmo documento ou telefone NA MESMA empresa.

2. **Histórico do cliente:** aba com orçamentos, contratos, compras no PDV, locações realizadas e em andamento, encomendas, pagamentos, pendências e valor total gasto (alimentada pelas etapas seguintes).

3. **Fornecedores:** dados fiscais e de contato (atacadistas de balões, descartáveis, fabricantes de painéis/móveis, artigos de festa), condições de pagamento, categorias, avaliação e produtos que fornece.

4. **Equipe e montadores:** dados, função (decorador, montador de painel/arco, motorista/entregador, conferente de acervo, atendente), vínculo (CLT, MEI, diarista), valor da diária, disponibilidade e documentos, com vínculo opcional a usuário.

5. **Vendedores e comissão:** percentual de comissão diferenciado por tipo de operação (venda de produto, locação de acervo e encomenda sob medida).

6. **Anexos genéricos e comprovantes:** serviço único de anexos (foto ou PDF) ligado a qualquer registro (cliente, pagamento, despesa, contrato, locação, encomenda), com miniatura, visualização, limite de tamanho, compressão de imagem e tipo (documento, comprovante, foto de entrega/devolução, referência de arco/encomenda). Será reutilizado em todas as etapas.

7. **Assistente de importação** (CSV ou Excel, com planilha modelo para baixar, mapeamento de colunas, pré-visualização, validação e relatório de erros) para trazer os clientes e fornecedores reais que já existem; exportação CSV; busca rápida por nome, telefone ou documento (integrada ao Caixa PDV).

Testes: validação de CPF/CNPJ, duplicidade só dentro da empresa, importação e anexos.

# ETAPA 6 --- Catálogo de produtos de venda, itens de locação, kits e serviços

Este sistema cadastra exclusivamente produtos de venda, itens físicos de locação, kits/combos de decoração, serviços de montagem/desmontagem/frete e encomendas sob medida. Não criar insumos culinários, fichas técnicas de pratos ou catálogo de serviços de buffet.

A) **Produto de venda** (artigos de festa, descartáveis, balões, velas, lembrancinhas, adereços): SKU, códigos de barras (vários), nome, descrição, categoria e subcategoria (ícone e cor), marca, unidade (unidade, par, conjunto, pacote, metro), custo, margem, preço de venda, preço promocional com período, até 8 fotos com compressão, variações (cor, tamanho, modelo, tema) com SKU e estoque próprios, estoque mínimo, localização na loja e dados fiscais opcionais (NCM, CEST, origem, CFOP).

B) **Item de locação** (arcos, painéis redondos/romanos, mesas cilindro, toalhas, louças decorativas, boleiras, iluminação, móveis, tapetes, personagens): MODELO (nome, categoria, fotos, dimensões, peso, cor, tamanho, modelo, tema, personagem/estampa, material, valor de reposição, caução sugerida, **percentual de locação sobre o custo com valor de locação sugerido e editável**) e UNIDADES FÍSICAS com código de patrimônio único (sequencial por categoria), etiqueta com QR Code, estado (disponível, alugada, em manutenção, em limpeza, perdida, baixada), data e custo de aquisição, histórico de uso e manutenção e local no depósito. Tabela de preços de locação (diária, fim de semana, semana, pacotes, preço específico por cliente, taxa de atraso, tempo de preparo/limpeza entre locações).

C) **Serviço de decoração e logística** (montagem no local, desmontagem, frete de entrega/retirada, consultoria de decorador): preço fixo, por hora ou por distância/bairro; tempo estimado; equipe necessária.

D) **Kit/combo "Pegue e Monte" ou completo** por tema (ex.: "Kit Fazendinha", "Kit Boho Minimalista"): composição de itens de locação, itens de venda e serviços, preço promocional do kit e verificação automática de disponibilidade de todos os componentes na data desejada.

E) **Catálogo visual para atendimento:** galeria bonita com fotos em alta qualidade, busca e filtros por grupo, cor, tema e personagem para mostrar ao cliente no balcão ou tablet; modo consulta rápida sem bloquear estoque.

**Funções transversais:** busca, filtros, ações em massa (reajuste por percentual), duplicar, assistente de importação CSV/Excel com planilha modelo, mapeamento, pré-visualização, validação e relatório de erros para importar produtos e itens de locação reais; exportação, etiquetas com código de barras e QR Code em PDF (para prateleiras e peças de locação), histórico de preços e relatório de itens sem giro e mais alugados.

Dados de exemplo de produtos, itens de locação, kits, clientes, fornecedores e encomendas da Loja ficam SOMENTE no banco separado do modo demonstração e nos testes, nunca no banco real.

Testes: cadastro e variações de produtos, preço por período, geração de unidades físicas, valor de locação por percentual, kits, importação e etiquetas.

# ETAPA 7 --- Financeiro base (ZiNC Decorações & Festas)

A base usada por todas as etapas seguintes.

1. Plano de contas simples (categorias de receita e despesa) e centros de custo (vendas loja, locações, encomendas e despesas administrativas).

2. **Contas a receber e a pagar:** parcelas, vencimento, juros e multa configuráveis, **comprovante anexado** (serviço de anexos), baixa parcial ou total, estorno, observações e origem (venda PDV a prazo/crediário, locação, encomenda, compra de mercadoria/acervo ou lançamento manual).

3. **Controle manual e parcelamento:** abrir um lançamento manual, calcular parcelas (mensal, a cada 15 dias ou semanal), registrar cada recebimento ou pagamento conforme ocorrer e permitir pagamentos parciais em datas diferentes. Considerar recebido só depois do lançamento ou confirmação.

4. **Despesa operacional avulsa** (aluguel da loja, luz, internet, embalagem etc.) sem precisar de compra.

5. Contas bancárias, caixas de PDV e carteiras e transferências entre contas DA MESMA empresa.

6. Formas de pagamento: Pix, dinheiro, transferência, cartão de débito, cartão de crédito, boleto, crediário/a prazo, vale-troca e outra.

7. Tela "Contas e fluxo" bonita, com indicadores (entradas recebidas, saídas pagas, resultado de caixa, saldo em aberto) e gráficos 2D por período (semanal, mensal e anual).

8. **Saldos iniciais (implantação):** informar, com uma data de corte, o saldo de cada conta bancária e gaveta de caixa e as contas a receber e a pagar que já estão em aberto (digitação ou importação por planilha), para começar a operar sem perder o que já existe.

9. Registre os recursos no registro de isolamento.

Testes: parcelas, juros e multa, baixa parcial, comprovante anexado e rateio exato de centavos.

# ETAPA 8 --- Estoque, compras e inventário (ZiNC Decorações & Festas)

Não tratar todos os bens como um único estoque. O sistema deverá oferecer levantamentos separados:

### A. Inventário patrimonial --- bens de uso contínuo e de longo prazo

Controlar bens utilizados na operação da própria loja, não destinados à venda nem ao aluguel aos clientes: computadores, notebooks, monitores, impressoras térmicas, leitores de código de barras, balcões, estantes, araras, máquinas, ferramentas e veículos da loja.

Campos mínimos: código patrimonial único, descrição, categoria, marca, modelo, número de série/identificação, foto, data de aquisição, fornecedor, documento de compra, custo de aquisição, valor residual quando informado, vida útil estimada, método e parâmetros de depreciação configuráveis, valor contábil calculado, localização, responsável, estado de conservação, garantia, apólice/seguro e situação (em uso, em manutenção, baixado, vendido ou perdido).

Funções obrigatórias:

1. Cadastro individual e etiqueta patrimonial com QR Code/código de barras.

2. Inventário físico periódico por leitura ou busca do código, com responsável, data, localização esperada e localização encontrada.

3. Comparação entre cadastro e contagem física, apontando bem não localizado, bem encontrado sem cadastro, divergência de localização e de estado.

4. Ajustes somente mediante autorização do Dono ou perfil autorizado, com justificativa e auditoria.

5. Histórico de movimentação entre locais da loja, responsáveis, manutenção, baixa e descarte.

6. Relatórios por categoria, localização, responsável, estado, idade, custo de aquisição, depreciação acumulada e valor contábil.

7. Exportação para contador e seguradora em PDF/CSV/Excel, sem afirmar que o sistema substitui escrituração contábil ou avaliação profissional.

8. Alertas de garantia, manutenção, seguro e revisão de inventário.

A depreciação deve ser configurável e transparente: guardar parâmetros e apresentar memória de cálculo. O contador valida os critérios contábeis e fiscais.

### B. Inventário de estoque --- mercadorias, acervo de locação e materiais com giro

Controlar separadamente:

* mercadorias e produtos destinados à venda na loja;

* peças e unidades físicas do acervo destinadas à locação;

* materiais de consumo utilizados na produção de encomendas (balões profissionais, fitas, cola quente, estruturas descartáveis) e embalagens.

O inventário deve contar quantidade física, comparar com o saldo do sistema e gerar divergências para aprovação. Deve permitir contagem cega ou com saldo visível conforme permissão, recontagem, contagem por corredor/prateleira/depósito, leitor de código de barras/QR, importação de planilha, justificativa e histórico de ajustes.

* Para produtos de venda: SKU, código de barras, variações, unidade, custo, preço, margem, estoque mínimo, ponto de reposição e localização.

* Para acervo de locação: modelo e unidades físicas individualizadas, código por unidade, etiqueta QR, disponibilidade, estado, localização, manutenção, limpeza, reserva e histórico de locações. A disponibilidade considera reservas e período de locação; a contagem física não libera automaticamente peça ainda alugada ou em conferência.

* Para materiais consumíveis: unidade, conversão, quantidade, estoque mínimo, lote e validade quando aplicável.

### C. Regra para não duplicar bens

O mesmo bem não pode ser contado simultaneamente como patrimônio de uso próprio e como mercadoria de venda ou acervo de locação. Relatórios separados: patrimônio de uso próprio; acervo de locação; estoque de mercadorias para venda; materiais consumíveis.

1. **Movimentações** (entrada, saída, ajuste, transferência entre LOCAIS da mesma empresa, perda, avaria, devolução, envio e retorno de manutenção), sempre com motivo, usuário e documento. O saldo vem das movimentações.

2. **Lotes e validade** para produtos consumíveis que tenham controle de lote ou vencimento (ex.: confetes comestíveis, sprays, balões especiais), com estoque mínimo, ponto de reposição e alertas na tela inicial.

3. **Inventário:** contagem por leitor de código de barras ou QR, comparação com o saldo e divergências com aprovação do ajuste. A primeira contagem pode ser marcada como **saldo inicial** (implantação), gerando as entradas de abertura do estoque.

4. **Compras:** pedido ao fornecedor (itens, condição e prazo), recebimento parcial ou total, entrada automática no estoque ou geração automática de unidades físicas no acervo de locação, geração de conta a pagar e importação opcional de XML de NF-e de entrada. Cada compra é classificada como **mercadoria para revenda**, **aquisição de acervo de locação**, **patrimônio de uso próprio**, **consumível** ou **despesa operacional**, com efeitos próprios no sistema.

5. Sugestão automática de compra pelo estoque mínimo e ponto de reposição dos produtos e materiais da Loja.

6. Relatórios: posição de estoque, curva ABC, giro, perdas, itens a vencer e histórico.

Testes: saldo após movimentações; recebimento parcial; alerta de validade; divergência de inventário de estoque; inventário patrimonial de bens duráveis; memória de cálculo demonstrativa da depreciação; movimentação de local/responsável; aprovação de baixa; e prevenção de dupla contagem entre patrimônio, acervo de locação, mercadorias e consumíveis.

# ETAPA 9 --- Loja: locação (agenda, disponibilidade, orçamento, operação e devolução)

1. **Disponibilidade** por item e período, considerando reservas confirmadas, reservas provisórias de orçamento (validade configurável), manutenção, limpeza e tempo de preparo entre locações; bloquear dupla reserva, inclusive de kits. **Orçamento é só proposta e NÃO bloqueia estoque** (salvo se o usuário ativar reserva provisória por prazo curto); a reserva definitiva é feita após a confirmação e o sinal (regra configurável).

2. **Calendário** mensal, semanal e linha do tempo por peça do acervo (estilo Gantt) com cores por status e arrastar para remanejar. **Agenda geral** de retiradas, montagens e devoluções por dia/semana/mês.

3. **Orçamento de locação e venda:** cliente, datas de retirada/evento/devolução, itens (busca rápida com foto), serviços (frete, montagem), descontos (com permissão), caução, validade; PDF bonito com fotos das peças e logo da Loja; envio por WhatsApp (link wa.me) e e-mail; status (rascunho, enviado, aprovado, perdido); conversão em reserva/locação e contrato com um clique.

4. **Reserva e locação:** sinal e forma de pagamento, saldo pago na retirada/entrega, parcelas no cartão; converter reserva em locação ou registrar locação direta no balcão.

5. **Operação:** Reservado → Separado → Retirado/Entregue → Em locação → Devolvido → Conferido → Encerrado, cada etapa com responsável, data e hora; checklist de saída e devolução por unidade física com fotos e comparativo; condição na devolução (sem avarias, com avaria, item faltante). A data prevista de devolução NÃO comprova o retorno: só a conferência física libera o item.

6. **Avarias, perdas e atrasos:** cobrança conforme o contrato (reposição, reparo, multa, diárias extras por atraso na devolução), com aprovação, conta a receber e abatimento da caução.

7. **Manutenção e limpeza:** ordens de serviço por unidade física bloqueando a disponibilidade, com custo e histórico. Itens em manutenção, perdidos ou indisponíveis nunca são oferecidos.

8. **Central comercial:** tela única, com filtros, que lista orçamentos, reservas, locações e encomendas e permite iniciar ou converter qualquer um deles.

9. Painel: devoluções e retiradas/entregas de hoje, devoluções atrasadas e itens em manutenção.

Testes: conflito de reservas, períodos e multas por atraso, kits, fluxo de status e orçamento sem bloqueio de estoque.

# ETAPA 10 --- Contratos (ZiNC Decorações & Festas)

1. **Modelos editáveis** com variáveis (`{{cliente.nome}}`, `{{cliente.cpf_cnpj}}`, `{{itens}}`, `{{periodo}}`, `{{data_retirada}}`, `{{data_devolucao}}`, `{{valor_total}}`, `{{caucao}}`, `{{forma_pagamento}}`, `{{multa_atraso}}`, e os dados da empresa contratada vindos do cadastro da Loja: `{{empresa.razao_social}}`, `{{empresa.cnpj}}`, `{{empresa.endereco}}`, `{{empresa.responsavel_nome}}` e `{{empresa.responsavel_cpf}}`). Modelos exclusivos da Loja: contrato de locação de artigos e kits de decoração; contrato de encomenda personalizada e venda parcelada. **Biblioteca de cláusulas** reutilizáveis e editáveis conforme permissão (conservação das peças, avarias e valor de reposição, atraso na devolução, cancelamento e reagendamento, caução, uso indevido, foro). Inclua modelo inicial de exemplo e o aviso: o texto deve ser revisado por um advogado.

2. **PDF profissional** (logo da Loja, numeração exclusiva, tabela de itens com fotos, cronograma de parcelas, checklist de entrega/retirada e termo de responsabilidade); visualizar, gerar, baixar e imprimir.

3. **Assinatura:** aceite digital em tela (desenho no balcão/tablet) ou por link com código de confirmação por WhatsApp/e-mail, registrando data, hora, IP e hash do documento, com PDF final carimbado; opção de assinatura física com anexo do digitalizado. Registrar data de envio e status de assinatura.

4. **Aditivos e versões** ligados ao contrato original, recalculando saldo, caução e reservas de acervo.

5. **Ciclo de vida:** Rascunho → Aguardando assinatura → Ativo → Concluído ou Cancelado, com regras de cancelamento e distrato.

6. Ao ativar: confirmar reservas de acervo, gerar parcelas e cobrança do sinal e agendar entrega ou retirada. O contrato fica vinculado ao cliente e ao orçamento, locação ou encomenda de origem, sem redigitar dados.

7. Tela de contratos com busca, filtros, vencimentos próximos e alerta de contratos sem assinatura.

Testes: variáveis, aditivo recalculando valores e reservas e regras de cancelamento.

# ETAPA 11 --- Loja: Caixa (PDV) estilo supermercado para orçamentos, vendas e aluguéis

O **Caixa PDV** é a tela principal de operação rápida da ZiNC Decorações & Festas: experiência de caixa de supermercado (rápida, grande, touch e teclado), **com visual simples e veloz** (sem gráficos 2D aqui).

TELA (cheia, claro e escuro): à esquerda o carrinho unificado (miniatura, tipo de item 

$$
Venda / Locação / Encomenda / Serviço
$$

, quantidade, período se for locação, preço, desconto) e o TOTAL grande; cliente e operador. À direita a busca sempre focada (o leitor de código de barras e QR Code funciona como teclado), abas de categorias com ícones e grade de ProductTiles; favoritos. Rodapé com atalhos: `F1` ajuda, `F2` buscar, `F3` cliente, `F4` desconto, `F5` suspender carrinho, `F6` retomar, `F7` modo aluguel/data, `F8` cancelar item, `F9` sangria/suprimento, `F10` finalizar e pagar, `F11` salvar como orçamento, `Esc` voltar.

1. **Controle de Caixa:** abertura (operador e fundo de troco), sangria, suprimento, fechamento cego com conferência por forma de pagamento, relatórios X e Z e apuração de diferença de caixa.

2. **Venda rápida no balcão:** leitura de código de barras, multiplicador (`3*código`), busca instantânea por nome ou SKU, seleção de variações (cor/tamanho), item de valor livre quando permitido, cancelamento de item/venda (permissão ou senha/PIN do gerente), desconto por item e no total (limite por perfil), suspender venda e retomar depois.

3. **Orçamento direto no PDV (`F11`):** montar o carrinho com produtos de venda, peças de locação (com datas) e serviços, vincular o cliente e salvar/imprimir ou enviar como Orçamento por WhatsApp sem baixar estoque nem exigir pagamento imediato; permitir puxar qualquer orçamento aprovado direto para o PDV com um clique.

4. **Aluguel no balcão (`F7`):** escolher ou cadastrar o cliente rapidamente, informar datas de retirada e devolução, bipar ou selecionar itens/kits com verificação de disponibilidade em tempo real, calcular caução e total; gerar o contrato de locação (ETAPA 10) e cobrar sinal ou total + caução no caixa; imprimir recibo com checklist e data de devolução. **Devolução no caixa:** ler o QR Code da unidade física, conferir o checklist de estado, cobrar eventuais atrasos ou avarias e registrar a devolução/abatimento da caução.

5. **Troca e devolução de venda:** registrar devolução de produto vendido com motivo e gerar crédito ao cliente (vale-troca) ou estorno.

6. **Pagamentos:** dinheiro com cálculo automático de troco, Pix, cartão de crédito (à vista e parcelado), débito, crédito do cliente/vale-troca, pagamento misto (ex.: parte Pix + parte dinheiro + parte cartão) e pagamento parcial com saldo em aberto (crediário) se o perfil permitir. Interface `PaymentProvider` (manual agora; provedores reais na ETAPA 13).

7. **Impressão e comprovantes:** recibo não fiscal em impressora térmica de 58 ou 80 mm (ESC/POS por USB, rede ou Bluetooth) e PDF/A4; comando para abrir gaveta de dinheiro; reimprimir; enviar comprovante por WhatsApp. A NFC-e entra na ETAPA 18.

8. **Desempenho e segurança operacional:** busca e carrinho instantâneos; se o servidor ficar inacessível momentaneamente, exibir aviso claro sem perder os itens do carrinho; som de bip e confirmação visual suave de operação concluída.

Testes: venda com pagamento misto, orçamento salvo e retomado no PDV, fechamento de caixa e aluguel no balcão com caução e devolução.

# ETAPA 12 --- Loja: Encomendas e produção sob medida

Para pedidos feitos sob medida, como **arcos de balões orgânicos/desconstruídos**, painéis sublimados personalizados, topos de bolo e kits temáticos sob encomenda. Menu próprio em "Encomendas" e integração com o PDV e a Agenda.

1. **Pedido de encomenda:** tipo (arco de balões, painel/estrutura personalizada, kit sob medida, outros), cliente, descrição detalhada, cores/tema, fotos de referência anexadas, data e horário de entrega ou retirada, valor total, sinal pago, saldo restante e forma de pagamento.

2. **Etapas de produção** com responsável e prazo: Pedido Recebido → Em Produção → Pronto/Conferido → Entregue/Retirado → Encerrado, com alerta de atraso e quadro kanban de produção (visual claro e colorido para a equipe de montagem).

3. **Materiais e custo:** baixa de consumíveis do estoque da Loja (pacotes de balões, fitas, suportes, tintas), apuração do custo real do pedido e margem de lucro.

4. **Financeiro e contrato:** gera conta a receber (sinal e saldo, com comprovantes) e permite usar o contrato de encomenda (ETAPA 10) ou recebimento direto no Caixa PDV (ETAPA 11).

5. Aparece na agenda de entregas/retiradas e na Central comercial; emite recibo e comprovante de entrega.

Testes: fluxo de etapas no kanban, baixa de materiais consumíveis, controle de saldo e alerta de atraso.

# ETAPA 13 --- Pagamentos: Pix e cartão

A documentação oficial do provedor é a fonte principal. Se não tiver certeza de um detalhe da API do Mercado Pago ou SumUp, diga que precisa ser conferido na documentação oficial em vez de inventar.

ARQUITETURA: interface `PaymentProvider` (`createPixCharge`, `getChargeStatus`, `cancelCharge`, `refund`, `createCardPayment`, `getPaymentStatus`) e `PaymentProviderConfig` desta empresa, com credenciais criptografadas.

1. **MANUAL (padrão):** Pix por chave (copia e cola e QR Code BR Code EMV, com chave, nome do recebedor e cidade vindos do cadastro da ZiNC Decorações & Festas; confirmação manual ou por conciliação) e cartão em maquininha comum (bandeira, tipo, parcelas, NSU, últimos 4 dígitos).

2. **MERCADO PAGO:** Pix com QR dinâmico e maquininha Point via API, em sandbox. Registre em `PENDENCIAS.md` que precisa de teste real.

3. Estrutura pronta para novos provedores sem mexer no PDV.

CONFIRMAÇÃO por consulta periódica (polling) e, opcionalmente, webhook em endereço público configurável. A tela do PDV e de cobranças mostra o QR do Pix com contagem regressiva e status ao vivo.

FUNÇÕES: link de pagamento (Pix ou cartão) para sinais de locações, encomendas e vendas à distância; parcelamento; estorno total ou parcial com permissão e auditoria; taxas por forma de pagamento para o valor líquido e a previsão de recebimento; conciliação com o extrato do provedor; relatório de recebimentos por forma de pagamento.

SEGURANÇA: nunca guardar número de cartão nem CVV; só tokens e IDs; credenciais criptografadas; logs sem dados sensíveis; idempotência (nunca cobrar duas vezes).

Testes: provedor simulado (pago, expirado, cancelado, estorno e falha de rede).

## Complemento obrigatório --- cadastro e operação de maquininhas de cartão

O sistema deve permitir cadastrar **qualquer maquininha/terminal de cartão**, independentemente da marca ou adquirente. A SumUp é a opção prioritária para integração, mas não pode ser a única opção disponível.

 1. Criar cadastro de terminais da ZiNC Decorações & Festas: apelido/nome de identificação (ex.: "Caixa 1", "Balcão Locação", "Entrega Externa"), marca, modelo, adquirente/provedor, número de série ou identificador (quando aplicável), estabelecimento/conta vinculada, caixa/local em que é utilizada, formas aceitas (débito, crédito, voucher quando aplicável), limites de parcelas, taxas por modalidade e parcela, prazo de recebimento, status (ativa, inativa, manutenção), observações e usuário responsável.

 2. Permitir cadastrar várias maquininhas da mesma marca e várias marcas diferentes. Não limitar a quantidade de terminais.

 3. **SumUp como integração prioritária:** criar adaptador próprio `SumUpPaymentProvider` e tela de configuração dedicada. Usar somente API, SDK, métodos de pareamento e recursos documentados oficialmente pela SumUp. Não inventar endpoints nem afirmar que todo modelo físico permite integração. Se um modelo não oferecer integração direta, permitir operação manual assistida com registro da transação.

 4. **Outras marcas:** suportar cadastro e uso manual de qualquer terminal (por exemplo, terminais de outras adquirentes), sem exigir API. Deixar arquitetura preparada para novos adaptadores oficiais no futuro.

 5. Em cada recebimento, registrar terminal utilizado, marca/adquirente, modalidade, número de parcelas, valor bruto, taxa aplicada, valor líquido estimado, NSU, código de autorização, bandeira, últimos quatro dígitos somente se fornecidos pelo comprovante/terminal, data da transação e previsão de recebimento. Nunca armazenar número completo do cartão nem CVV.

 6. No PDV e nas telas de pagamento, permitir selecionar a maquininha cadastrada. Mostrar somente terminais ativos e compatíveis com a modalidade escolhida. Permitir pagamento dividido entre dinheiro, Pix e uma ou mais maquininhas.

 7. Relatórios por terminal, marca/adquirente, modalidade, taxas, parcelas, valores brutos/líquidos, vendas canceladas e estornos. Conciliação com extrato/relatório do provedor quando disponível.

 8. Se a integração não puder confirmar automaticamente a transação, permitir confirmação manual com registro do operador e evidência/comprovante, mantendo status claro (pendente, aprovado, recusado, cancelado, estornado, aguardando conciliação).

 9. Credenciais e tokens criptografados; logs sem dados sensíveis; idempotência para evitar cobranças duplicadas; permissões para configurar terminais, estornar e consultar relatórios.

10. Testes automatizados com provedor simulado para pagamento aprovado, recusado, expirado, cancelado, estornado, falha de rede, taxa por modalidade e seleção de terminal. Integração real SumUp deve ficar marcada em `PENDENCIAS.md` até teste com conta e equipamento reais.

# ETAPA 14 --- Financeiro avançado (ZiNC Decorações & Festas)

1. **Conciliação bancária** com importação de extrato OFX/CSV e sugestão de correspondências.

2. **Cobrança:** lista de inadimplentes, lembretes por WhatsApp (texto pronto), link de pagamento, renegociação e bloqueio de cliente inadimplente nas operações de crediário e locação conforme regra e permissão.

3. **Comissões** de vendedores e atendentes por venda, locação e encomenda, com fechamento e pagamento.

4. **Relatórios:** DRE da ZiNC Decorações & Festas, por categoria (vendas, locações, encomendas); fluxo de caixa realizado e projetado (12 meses); balancete simplificado; contas a pagar e a receber por período; **retorno sobre investimento (payback) e lucro por item do acervo de locação**. Gráficos 2D com a visualização Gráfico/Tabela.

5. **Fechamento mensal:** travar o período (só o Dono reabre), com registro na auditoria.

6. **Exportação para o contador:** CSV/Excel de lançamentos por período. Não implementar folha de pagamento nem escrituração contábil.

Testes: conciliação, comissões, cálculo de payback de item de locação e fechamento de período.

# ETAPA 15 --- CRM, vendas e fidelidade da Loja (ZiNC Decorações & Festas)

1. **Leads e solicitações de orçamento:** origem (Instagram, WhatsApp, vitrine, indicação, Google), interesse (compra de artigos, locação de kit/acervo, encomenda de arco/personalizado), data prevista da festa/uso, valor estimado, vendedor responsável e histórico de contatos.

2. **Funil comercial em kanban** colorido (Novo Contato, Orçamento Enviado, Negociação, Reserva/Pedido Fechado, Perdido) com arrastar e soltar, motivo de perda (ex.: peça indisponível na data, preço, desistência) e tempo por etapa. Fechar um lead cria o orçamento/pedido correspondente.

3. **Tarefas e lembretes:** follow-up de orçamentos enviados, visitas à loja para escolha de tema/acervo e notificações.

4. **Comunicação:** mensagens prontas com variáveis (nome do cliente, resumo do orçamento, data de retirada/devolução, link de pagamento) e botão "abrir no WhatsApp" (wa.me); camada preparada para a API oficial do WhatsApp Business no futuro, sem implementá-la agora.

5. **Desempenho comercial:** metas por vendedor, ranking e taxa de conversão por origem e tipo de operação (venda, locação, encomenda).

6. **Fidelidade e promoções da Loja:** programa simples de pontos ou cashback nas compras e locações, cupons de desconto configuráveis (validade, valor mínimo, limite de uso) e lista de aniversariantes e clientes inativos para campanhas.

Testes: movimentação no funil, conversão de lead em orçamento e validade de cupom de desconto.

# ETAPA 16 --- Logística de entregas, retiradas e montagem da Loja

1. **Veículos da Loja** (placa, modelo, capacidade de carga, manutenção e documentos com vencimento) e motoristas.

2. **Agenda de entregas, retiradas, montagens e desmontagens:** controle de entrega e busca de peças de locação e encomendas (arcos/painéis) com janela de horário, endereço do cliente, responsável, lista de peças/volumes e status; visualização em lista, calendário e mapa simples; roteirização básica; checklist de carga no veículo.

3. **Comprovante de entrega e retirada:** assinatura digital em tela no celular/tablet e fotos das peças entregues e recolhidas, ligado diretamente ao contrato de locação ou pedido de encomenda.

4. **Escalas de montagem e logística:** escalas de montadores de decoração, motoristas e ajudantes freelancers, com disponibilidade, alerta de conflito de horário, confirmação por WhatsApp, presença, diárias e horas extras.

5. **App web para celular (PWA, acessível pelo IP do servidor)** para motorista e equipe de montagem: roteiro de entregas/retiradas do dia, checklist de conferência das peças por QR Code, registro de fotos e assinatura do cliente na entrega/recolhimento, funcionando com sinal fraco e sincronizando depois.

Testes: conflito de escala de montagem, fechamento de diárias e fluxo de entrega/retirada com assinatura e fotos.

# ETAPA 17 --- Painel do Dono, relatórios e aprovações da Loja

O painel mostra somente dados da ZiNC Decorações & Festas.

1. **Painel da Loja:** faturamento do dia e do mês, ticket médio, comparativo vendas x locações x encomendas, lucro estimado, saldo de caixa, contas vencendo e atrasadas, entregas e devoluções da semana, devoluções atrasadas, estoque crítico e metas.

2. **Gráficos 2D:** comparação ao período anterior e atualização automática, com opção de visualizar os mesmos dados em tabela.

3. **Indicadores:** desempenho por item de locação (taxa de ocupação, receita gerada, custo de manutenção, payback e itens parados sem giro), itens mais alugados, produtos mais vendidos, histórico comercial do cliente, vendas por categoria, ticket médio, margem e desempenho de vendedores.

4. **Central de aprovações:** descontos acima do limite no PDV/orçamento, cancelamentos de venda/locação, estornos, isenção de multa/avaria, compras acima de um valor, reabertura de período e ajustes de estoque/acervo; o Dono aprova pelo painel, inclusive no celular.

5. Alertas configuráveis (ex.: devolução atrasada, peça em manutenção com reserva próxima, estoque mínimo atingido); relatórios exportáveis em PDF e Excel com filtros salvos e envio agendado por e-mail.

Testes: cálculo dos indicadores da Loja e fluxo de aprovação.

# ETAPA 18 --- Nota fiscal (NFC-e, NF-e e NFS-e)

Camada FISCAL por adaptador, sem criar regras tributárias do zero.

1. Interface `FiscalProvider` com **NFC-e** (cupom fiscal eletrônico no Caixa PDV), **NF-e** (venda de mercadorias, remessa e retorno de locação quando exigido pela legislação estadual/contador, e devolução) e **NFS-e** (serviços de decoração, montagem e frete), implementada para um serviço de emissão por API (Focus NFe ou PlugNotas). Se tiver dúvida de um detalhe da API, diga que precisa ser conferido na documentação oficial; use homologação.

2. **Configuração desta empresa:** dados cadastrais (CNPJ, inscrições, endereço e regime tributário) puxados do cadastro da ZiNC Decorações & Festas (ETAPA 3), mais ambiente, token, certificado A1 enviado ao provedor, série, CSC (para NFC-e) e regime tributário. A Loja emite exclusivamente com o próprio CNPJ.

3. Perfis tributários por produto e operação (CFOP, CST/CSOSN, NCM e alíquotas) configuráveis, nunca fixos no código, incluindo os campos da reforma tributária (CBS e IBS) quando definidos.

4. Locação e serviços: separar linhas de locação, venda de produtos e serviços (frete, montagem) conforme orientação do contador; regra configurável.

5. Fluxo: emitir, acompanhar, reenviar, cancelar, carta de correção, inutilizar; guardar XML e PDF (DANFE/DANFE NFC-e); imprimir NFC-e automaticamente na tela do Caixa PDV.

6. Contingência: se a emissão falhar por queda de internet ou instabilidade da SEFAZ, a venda no PDV conclui normalmente e a nota vai para fila de reenvio com alerta.

7. Aviso: a configuração fiscal deve ser validada pelo contador antes de produção.

Testes: provedor simulado (autorizada, rejeitada, cancelada e fila de contingência).

# ETAPA 19 --- Backup, segurança, atualização assistida e instaladores finais

1. **Backup:** automático diário do banco e dos anexos da ZiNC Decorações & Festas, retenção configurável, cópia para pasta escolhida (pen drive, HD ou rede) e opcionalmente nuvem; backup manual com um clique; restauração guiada com verificação de integridade. O banco pertence exclusivamente à ZiNC Decorações & Festas, e backup e restauração ficam restritos ao Dono. Tela "Backup e segurança" bonita, com data do último backup e botão grande.

2. **ATUALIZAÇÃO ASSISTIDA VIA GITHUB:**

   * O código-fonte fica em repositório privado próprio da Loja; os instaladores da Loja são publicados em um **repositório público só de releases** (ex.: `zinc-decoracoes-releases`), porque o app instalado não deve carregar chave de acesso a repositório privado.

   * Workflow `release.yml`, disparado ao publicar uma Release no GitHub: a **versão vem do nome da tag** (ex.: `v0.2.0`), gera `.exe` (Windows) e `.deb` (Linux/Pop!\_OS) com `electron-updater` e publica os instaladores e o `latest.yml` no repositório de releases, usando uma chave guardada nos segredos do GitHub. Escreva o PASSO A PASSO para leigos: criar o repositório de releases, criar a chave e cadastrar o segredo, sincronizar o código do AI Studio com o GitHub e publicar uma Release pelo site.

   * No app instalado: verificar ao abrir e a cada poucas horas; mostrar aviso bonito "Nova versão X disponível" com as novidades (texto da Release) e os botões **Atualizar agora** e **Depois**; só Dono e administrador aprovam; avisar se houver Caixa PDV aberto.

   * Ao aprovar: **backup automático** (banco e anexos) → download → instalação → reinício → migração do banco; **se a migração falhar, restaurar o backup sozinho** e avisar. Manter os últimos backups de atualização.

   * **Mesma versão em todos os computadores:** o servidor informa a versão; um terminal/caixa cliente com versão diferente mostra "atualize este computador" e não deixa usar até igualar.

   * No `.deb`, a atualização pede a senha de administrador; confira se a versão do `electron-builder` e do `electron-updater` usadas suportam `.deb` e registre em `PENDENCIAS.md`. Sem certificado de assinatura, o Windows pode mostrar aviso de segurança.

   * Registrar em `PENDENCIAS.md` que isso só se valida publicando duas versões (ex.: 0.1.0 e 0.1.1) e atualizando de uma para a outra.

3. **Segurança:** HTTPS opcional na rede local (certificado autoassinado), rate limit, cabeçalhos seguros, criptografia de campos sensíveis, política de senha, sessões com expiração, logs de acesso e checagem de vulnerabilidades no CI.

4. **LGPD (ZiNC Decorações & Festas):** exportar e anonimizar dados de um cliente, registro de consentimento e política de retenção.

5. **Acesso remoto entre unidades ou computadores autorizados da ZiNC Decorações & Festas:** guia para configurar uma VPN (por exemplo Tailscale) para o computador do depósito ou filial usar o modo Cliente com segurança. Registrar como "precisa de teste real".

6. **Instaladores finais:** `.exe` (NSIS) e `.deb` gerados via GitHub Actions com ícone violeta, versão, assistente em português, atalhos e desinstalador que preserva os dados; assinatura de código quando houver certificado; teste em Windows 10/11 e Pop!\_OS (pendência para o usuário baixar do GitHub e testar).

7. **Modo suporte:** tela de diagnóstico (versão, banco, impressoras térmicas, leitores de código de barras, conexão com o servidor e provedores) integrada ao diagnóstico da ETAPA 4, com exportação de logs.

8. **Documentação:** guia de instalação para leigos (incluindo o assistente de primeira configuração e como baixar/instalar os `.exe` e `.deb` gerados pelo GitHub Actions), guia do administrador, guia do operador de Caixa PDV e guia de locação/encomendas da Loja.

Testes: backup e restauração de ponta a ponta, atualização com migração e reversão, e checagem de versão cliente x servidor.

# ETAPA 20 --- Revisão final de qualidade e polimento visual

Sem criar funcionalidades novas.

1. Leia todos os arquivos de `docs/registro/` e confira, módulo por módulo: todo modelo Prisma usado existe; toda rota chamada pelo front existe com o mesmo método, caminho e formato; toda função do `@zinc/shared` importada existe com a mesma assinatura. Liste cada inconsistência e corrija os arquivos afetados.

2. **Varredura de escopo e termos proibidos** em código, textos, PDFs e documentos: garantir zero referência a buffet gastronômico, fichas técnicas de culinária, cardápios, eventos de salão ou multiempresa; garantir isolamento completo dos dados da ZiNC Decorações & Festas.

3. **Polimento visual:** padronizar espaçamentos, paleta violeta/rosa, ícones, estados vazios, carregamento e mensagens; conferir que toda tela está no registro de menus, aparece na busca Ctrl+K e em "Onde fica cada função?"; conferir os gráficos 2D, a visualização Gráfico/Tabela e o modo escuro nesta instalação.

4. Desempenho (listas grandes, busca instantânea no Caixa PDV, calendário Gantt de locação), acessibilidade e responsividade.

5. **Testes Playwright completos da Loja:** abertura de caixa e venda no PDV com Pix e cartão → orçamento no PDV e conversão → aluguel no balcão com caução, contrato, entrega e conferência de devolução → encomenda de arco de balões do pedido à entrega → erro com "Copiar para a IA" → backup e restauração.

6. **MODO DEMONSTRAÇÃO** com dados completos da ZiNC Decorações & Festas (clientes, fornecedores, produtos de venda, peças e kits de locação, encomendas e vendas no PDV), usando um **banco SEPARADO** do banco real. Ao ativá-lo (Configurações → Sistema, só o Dono), o sistema mostra uma faixa bem visível `MODO DEMONSTRAÇÃO — dados fictícios` e nunca mistura nem altera o banco real; ao sair, volta ao banco real intacto. A instalação real nunca vem com dados fictícios.

7. **ENTRADA EM OPERAÇÃO REAL ("Iniciar operação real"):** para quem testou no banco real antes de começar a operar. Botão exclusivo do Dono que faz **backup automático**, apaga os dados operacionais de teste (clientes, fornecedores, produtos, acervo de locação, estoque, vendas PDV, locações, contratos, encomendas, financeiro, anexos e numerações de documentos), **mantém** o cadastro da ZiNC Decorações & Festas, usuários, perfis, configurações e modelos de contrato, exige digitar uma palavra de confirmação e registra na auditoria. Em seguida abre o **roteiro de implantação**: importar os cadastros reais, informar os saldos iniciais (ETAPAS 7 e 8), conferir e começar a operar. Testes: o modo demonstração não altera o banco real; "Iniciar operação real" faz o backup, preserva empresa, usuários, perfis e configurações e apaga só os dados operacionais.

8. Manual do usuário por perfil (dono, operador de caixa PDV, vendedor/atendente, estoquista/acervo e logística) e guia de primeiros passos dentro do sistema.

9. Atualize `PENDENCIAS.md` com tudo o que ficou sem verificação real e os riscos conhecidos, e o pacote vivo.

# DEPOIS DE TERMINAR TODAS AS ETAPAS

Avise o usuário, em português, que o código foi escrito e que, como o Google AI Studio não gera instaladores `.exe` e `.deb` sozinho, ele precisa:

1. Sincronizar/enviar o código para o repositório do **GitHub** e rodar/conferir o `ci.yml` (`pnpm -r typecheck`, `pnpm -r test` e resumo do GitHub Actions);

2. Colar os erros reais na conversa (ou usar o botão "Copiar erro para a IA" do sistema) para você corrigir;

3. Rodar o workflow de build/release no **GitHub Actions** para gerar os instaladores **`.exe` (Windows)** e **`.deb` (Linux / Pop!\_OS)** na nuvem, baixar os arquivos gerados e testar na prática com a impressora térmica, o leitor de código de barras, o Mercado Pago/SumUp em sandbox, a VPN entre os endereços, a atualização via GitHub, o contador (fiscal) e o advogado (contrato).

# ORIENTAÇÃO FINAL PARA A IA QUE VAI DESENVOLVER

1. Este MD é a especificação integral da **ZiNC Decorações & Festas**. Não procure implementar sistema de buffet ou eventos gastronômicos dentro dele.

2. Antes de cada etapa, confira o escopo e os registros. Não omita itens, subtarefas, validações, telas ou testes.

3. Quando um trecho disser "desta empresa", neste projeto significa **exclusivamente a ZiNC Decorações & Festas nesta instalação**, sem multiempresa.

4. O cadastro da empresa deve ser real e editável pelo Dono. O modo demonstração usa dados fictícios em banco separado.

5. A SumUp deve receber prioridade de integração, mas o sistema precisa aceitar cadastro e operação de terminais de qualquer marca, inclusive operação manual quando não existir integração oficial.

6. Ao final de cada etapa, apresente: arquivos criados/alterados, testes que o usuário deve executar (no AI Studio/navegador e/ou via sincronização com GitHub Actions), o que deve aparecer na tela, pendências de teste real e sugestão de commit.

7. Nunca declare que executou ou testou algo se não o fez.

8. Ao concluir todas as etapas, informe que o código precisa ser sincronizado/executado e validado pelo usuário, seguindo os comandos do README e o GitHub Actions para gerar os instaladores `.exe` e `.deb`. Corrija os erros reais que ele trouxer.
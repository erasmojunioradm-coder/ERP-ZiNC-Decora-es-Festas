# ETAPA 3 — Cadastro da Empresa, Login, Recuperação de Senha, Perfis e Auditoria

## Resumo Técnico
- **Banco de Dados (`0002_etapa3_auth_company`):**
  - `Company`: registro único (`id = "zinc-loja-unica"`) migrado com segurança a partir de `CompanyProfile`, armazenando razão social, nome fantasia, CNPJ validado, IE/IM, regime tributário, CEP/endereço, contatos, chave Pix, dados de cobrança/orçamento e logo (`logoDataUrl`).
  - `Employee`, `Role`, `Permission`, `RolePermission`, `User`, `UserPermissionOverride`, `Session`, `PasswordResetToken`, `AuditLog`, `Setting`, `DocumentSequence`.
- **Segurança & Sessão:**
  - Senhas e PINs (4 a 6 dígitos) armazenados exclusivamente com hash `Argon2id` (`apps/server/src/security/crypto.ts`).
  - Cookies `httpOnly` com detecção automática de contexto HTTPS (`SameSite=None; Secure; Partitioned`) vs LAN HTTP (`SameSite=Lax`), além de suporte a `Authorization: Bearer` em memória para sessões embarcadas.
  - Bloqueio temporário por 15 minutos após 5 tentativas consecutivas de senha incorreta (`423 ACCOUNT_LOCKED`).
  - Códigos de recuperação de senha (`ZINC-XXXX-XXXX`) com expiração de 15 minutos, hash SHA-256 no banco e invalidação atômica após uso único.
  - Auditoria sanitizada (`AuditLog`) para criação, alteração, bloqueios, redefinição de senha, troca por PIN e alterações fiscais sensíveis.
- **Telas & Fluxos no Frontend:**
  - **Assistente de Primeiro Acesso (`FirstSetupWizardPage.tsx`):** 3 passos para criar a conta do Dono e cadastrar os dados iniciais da ZiNC Decorações & Festas (executado uma única vez).
  - **Login e Recuperação (`LoginPage.tsx`):** autenticação por e-mail/senha, troca obrigatória de senha provisória (`MandatoryPasswordChangePage`) e recuperação guiada com código único emitido pelo Dono.
  - **Administração -> Empresa (`CompanyProfilePage.tsx`):** edição completa dos dados da ZiNC com confirmação de senha do Dono ao alterar CNPJ, Razão Social ou Regime Tributário, além de recorte de logo offline.
  - **Administração -> Perfis (`UsersAndRolesPage.tsx`):** gestão de Funcionários (sem acesso obrigatório), Usuários com perfis de acesso e exceções individuais, matriz dos 8 perfis iniciais (`Dono`, `Administrador`, `Gerente`, `Vendedor`, `Caixa`, `Financeiro`, `Estoquista`, `Logística`) e trilha de auditoria de segurança.
  - **Menu do Usuário (`TopBar.tsx` + `MyProfilePage.tsx` + `PinSwitchModal.tsx`):** foto/avatar recortada no navegador, troca de senha, configuração de PIN rápido do PDV e troca instantânea de operador no balcão.

# Pendências de Teste Real (PENDENCIAS.md)

Os itens abaixo dependem de ambiente externo ou hardware real e permanecem pendentes até execução pelo usuário:

- [ ] **GitHub Actions CI (`ci.yml`):** Enviar código ao repositório privado no GitHub e confirmar execução verde na nuvem.
- [ ] **Geração dos instaladores `.exe` e `.deb` (`build-installers.yml`):** Rodar o workflow no GitHub Actions (`windows-latest` e `ubuntu-latest`) e baixar os artefatos gerados.
- [ ] **Instalação real no Windows 10/11 (`.exe`):** Testar instalador NSIS, consentimento de liberação da porta 4320 no Firewall do Windows, inicialização em modo SERVIDOR e verificação do motor Prisma fora do `app.asar`.
- [ ] **Instalação real no Pop!_OS / Ubuntu (`.deb`):** Instalar via `sudo apt install ./arquivo.deb`, liberar porta 4320 no `ufw` se necessário e confirmar funcionamento em modo SERVIDOR.
- [ ] **Comunicação em rede local (SERVIDOR + CLIENTE):** Abrir em um segundo computador como CLIENTE apontando para o `IP:4320` do SERVIDOR e confirmar conexão em `/health`.
- [ ] **Assistente de primeira configuração:** Fluxo completo do primeiro acesso será implementado na **ETAPA 3** (atualmente a tela inicial detecta e informa quando `hasCompany === false`).

# Pendências de Teste Real (PENDENCIAS.md)

Os itens abaixo dependem de ambiente externo ou hardware real e permanecem pendentes até execução pelo usuário:

- [ ] **GitHub Actions CI (`ci.yml`):** Enviar código ao repositório privado no GitHub e confirmar execução verde na nuvem.
- [ ] **Geração dos instaladores `.exe` e `.deb` (`build-installers.yml`):** Rodar o workflow no GitHub Actions (`windows-latest` e `ubuntu-latest`) e baixar os artefatos gerados.
- [ ] **Instalação real no Windows 10/11 (`.exe`):** Testar instalador NSIS, consentimento de liberação da porta 4320 no Firewall do Windows, inicialização em modo SERVIDOR e verificação do motor Prisma fora do `app.asar`.
- [ ] **Instalação real no Pop!_OS / Ubuntu (`.deb`):** Instalar via `sudo apt install ./arquivo.deb`, liberar porta 4320 no `ufw` se necessário e confirmar funcionamento em modo SERVIDOR.
- [ ] **Comunicação em rede local (SERVIDOR + CLIENTE):** Abrir em um segundo computador como CLIENTE apontando para o `IP:4320` do SERVIDOR e confirmar conexão em `/health`.
- [x] **Assistente de primeira configuração (ETAPA 3):** Implementado em 3 etapas com bloqueio após conclusão e validação em testes de servidor.
- [ ] **Envio real de e-mail SMTP para recuperação de senha:** Fluxo offline local com código emitido pelo Dono já funciona 100%; envio automático por e-mail depende de configuração de credenciais SMTP reais pelo usuário quando desejar habilitar envio externo.
- [ ] **Impressora térmica ESC/POS (58mm/80mm) e gaveta de dinheiro físicas (ETAPA 11):** Os comandos binários ESC/POS (incluindo pulso `ESC p` da gaveta) e os PDFs A4/80mm já são gerados 100% offline; o disparo físico em balcão depende de teste presencial com o hardware da loja.
- [ ] **Abertura de WhatsApp real em celular/WhatsApp Web da loja (ETAPA 9–12):** Os links `wa.me` com resumo financeiro/produção estão integrados em Orçamentos, Contratos e Encomendas; validar abertura no WhatsApp Desktop/Web instalado no balcão da loja.
- [ ] **Integração online de maquininhas (SumUp / Mercado Pago API) e transmissão SEFAZ com Certificado A1 real (ETAPA 13):** Os cálculos de MDR, BR Code Pix offline com CRC-16, criptografia AES-256-GCM de credenciais, conciliação na Cat. `2.08`, XML e DANFE Auxiliar PDF já funcionam 100% offline; a liquidação em tempo real via webhook/API de adquirente e a transmissão síncrona ao webservice SEFAZ/Prefeitura dependem de credenciais reais e Certificado Digital A1 instalados na loja.

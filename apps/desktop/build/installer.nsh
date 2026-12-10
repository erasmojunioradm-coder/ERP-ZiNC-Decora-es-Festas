!macro customInstall
  MessageBox MB_YESNO|MB_ICONQUESTION "Se este computador for o SERVIDOR da ZiNC Decorações & Festas, os outros computadores da loja precisarão acessar a porta 4320.$\r$\n$\r$\nDeseja liberar a porta TCP 4320 no Firewall do Windows agora?" IDNO skipFirewallRule
    nsExec::ExecToLog 'netsh advfirewall firewall add rule name="ERP ZINC Decoracoes (Porta 4320)" dir=in action=allow protocol=TCP localport=4320'
  skipFirewallRule:
!macroend

!macro customUnInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ERP ZINC Decoracoes (Porta 4320)"'
!macroend

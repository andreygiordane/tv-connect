# Próximos passos (atualizado em 18/12/2026)

Feito: painel "TV Connect" novo, TVs com conteúdo próprio, programação, relatórios,
instaladores em `dist/` (.deb e .exe).

## O que falta

- [ ] Reinstalar o .deb final (`sudo apt install --reinstall ./dist/tvconnect_2.0.0_amd64.deb`)
      e `tvconnect importar "$PWD/videos"`. Reiniciar o computador e conferir.
- [ ] Testar o .exe num Windows de verdade (só foi testado no Wine).
- [ ] Testar numa TV de verdade (tela cheia e imagem).
- [ ] Fixar o IP do servidor no roteador (o IP já mudou uma vez).
- [ ] Decidir sobre a senha do painel.

Cópia do projeto anterior ao painel novo: `backup/antes-do-painel-novo.tar.gz`.

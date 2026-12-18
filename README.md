# TV Connect

Servidor de vídeos e imagens para as TVs da rede local, com painel de controle.
A transmissão é **sem áudio** (os arquivos não são alterados).

![Visão geral do painel](docs/visao-geral.png)

| Playlists | Tela individual |
|---|---|
| ![Playlists](docs/playlists.png) | ![Tela individual](docs/tela-individual.png) |
| **Biblioteca de mídia** | **Programação** |
| ![Biblioteca de mídia](docs/biblioteca.png) | ![Programação](docs/programacao.png) |

<sub>Imagens dos filmes nas capturas: curtas da [Blender Studio](https://studio.blender.org/films/), licenças Creative Commons Attribution.</sub>

## Instalar

### Windows 10/11 (64 bits)

Execute `TVConnect-Setup-2.0.0.exe` como administrador. Ele instala o serviço **TV Connect**,
que inicia com o Windows sem precisar de login, libera a porta 8080 para a rede local e cria o
atalho do painel. Iniciar, parar e reiniciar ficam no menu Iniciar.
Vídeos e dados: `C:\ProgramData\TVConnect`. O instalador não é assinado: o SmartScreen pode
avisar ("Mais informações" > "Executar assim mesmo").

### Linux (Ubuntu/Debian 64 bits)

    sudo apt install ./tvconnect_2.0.0_amd64.deb

Inicia com o computador, sem login. Gerenciar: atalho "TV Connect" ou
`tvconnect status|iniciar|parar|reiniciar|logs`. Para levar vídeos e playlists de uma pasta:
`tvconnect importar /caminho/videos`. Vídeos e dados: `/var/lib/tvconnect`.
Outra porta: `PORT=9000` em `/etc/default/tvconnect`.

## TVs

Abra `http://IP-DO-SERVIDOR:8080` no navegador da TV; ela aparece no painel. Use `?tv=nome`
para um endereço fixo (botão "Adicionar player"). Sem imagem em TV antiga: `?mjpeg`.

**Tela cheia:** a página tenta entrar sozinha; a maioria dos navegadores exige apertar OK
(qualquer tecla) uma vez. Num computador ou mini-PC ligado à TV, o modo quiosque dispensa isso:
`chrome --kiosk http://IP:8080/?tv=recepcao`.

## Painel

`http://IP-DO-SERVIDOR:8080/painel` (use o IP, não o nome da máquina). Visão geral, playlists,
players, tela individual, biblioteca, programação por horário, relatórios e configurações.
Sem senha por padrão: defina em Configurações. A transmissão em si não tem senha.

Cada conteúdo diferente no ar usa um FFmpeg próprio: muitas TVs com conteúdos diferentes
pedem um processador melhor.

## Desenvolvimento

Requisitos: Node.js 18+ e FFmpeg.

    npm install
    npm start          # usa ./videos
    npm test
    npm run build      # gera o .deb e o .exe em dist/

Outras fontes: `node server.js screen|camera|test|arquivo.mp4`.
Variáveis: `PORT`, `HOST`, `MEDIA_DIR`, `FPS`, `PANEL_PASSWORD`, `FFMPEG_PATH`, `FFPROBE_PATH`.

## Licença

[GNU AGPL v3.0](LICENSE).

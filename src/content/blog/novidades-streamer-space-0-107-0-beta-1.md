---
title: "Novidades da 0.107.0-beta.1: overlays, automações e Chat TTS"
description: Configure overlays para o TikTok LIVE Studio, monte fluxos com várias ações e ajuste como o narrador lê o chat.
publishedAt: 2026-12-07
cover: guia/imagens/painel-da-live.png
audio: blog/audio/novidades-streamer-space-0-107-0-beta-1.mp3
---

A **0.107.0-beta.1** trouxe o domínio local para overlays no Windows e no Linux, mais opções no editor de fluxos e novos controles de leitura do Chat TTS. A versão também ajustou a contagem de combos de presentes e a previsão dos pedidos de música. [Ver notas da versão](../../changelog/#v0.107.0-beta.1)

## Overlays no TikTok LIVE Studio e no OBS

Em **Configurações**, você pode ativar o domínio local **overlay.streamerspace.com.br**. Com o domínio configurado, **Copiar link** gera um endereço sem número de porta. No Windows, ele pode ser usado na fonte de link do TikTok LIVE Studio. O endereço funciona no mesmo computador, com o Streamer Space aberto. A ativação pede permissão de administrador e requer a porta 80 livre.

A barra lateral reúne **Cenas**, **Widgets** e **Telas**, com visualização em lista ou grade. Os contadores de curtidas e espectadores permitem ocultar o título e ajustar as cores do título, do ícone e do número separadamente. Ao testar um alerta de tela, você pode escolher se ele aparece só na prévia ou na fonte usada na transmissão.

## Um evento, várias ações

Você pode criar dois blocos de **Presente** com nomes e filtros diferentes. Por exemplo, um presente pode acionar um som, enquanto outro exibe um alerta e inicia uma espera. Cada saída pode ligar a vários blocos, e a opção **Mover para um novo evento** permite separar uma conexão que já existe. Os fluxos de seguidores também podem ignorar repetições do mesmo perfil durante a live.

Se o TikTok interromper um combo de presentes sem enviar a confirmação final, o app pode recuperar a contagem observada. Se a confirmação chegar depois, ele acrescenta apenas os presentes que ainda faltavam.

## Leitura do chat, mídia e pedidos de música

No **Chat TTS**, ajuste a expressividade da voz e escolha como ler abreviações, caracteres especiais e links. O narrador também pode remover formatação Markdown e HTML e substituir palavras bloqueadas por uma expressão de sua escolha, preservando o restante da mensagem.

A biblioteca ganhou cards para áudios, GIFs, imagens e vídeos, com opções para ouvir ou abrir as mídias. Nos alertas de tela, você pode usar um GIF ou uma imagem estática como animação e escolher uma imagem separada para o alerta. No YouTube Music, o painel acompanha o tempo da faixa atual, e o widget estima quando os próximos pedidos começam enquanto o player está tocando.

Se encontrar um problema ao testar, use **Reportar erro** no aplicativo para revisar o diagnóstico e anexar uma captura de tela. Para instalar a beta mais recente, selecione **Pré-release (beta)** na seção de downloads. [Baixar Streamer Space](../../#download)

---
title: Conecte um jogo aos eventos da sua live
description: Use a API de Eventos para testar como um jogo ou widget pode reagir ao chat, a curtidas e a presentes.
publishedAt: 2026-12-04
cover: guia/imagens/simulacao.png
audio: blog/audio/conecte-um-jogo-aos-eventos-da-live.mp3
---

A API de Eventos permite que um jogo, aplicativo ou widget receba eventos do Streamer Space por WebSocket. Você pode testar uma integração no mesmo computador antes de usá-la em uma transmissão.

## Comece pelo jogo de exemplo

1. Abra o Streamer Space Desktop e copie o endereço exibido no menu **API de Eventos**.
2. Siga as instruções da [documentação para rodar o jogo de exemplo](../../documentacao/api-de-eventos/). Use o endereço local indicado para abrir o jogo no navegador.
3. Conecte o exemplo e use **Simular** no painel. Observe como o jogo responde aos diferentes eventos.

## Use a referência para integrar seu próprio jogo

A documentação mostra o nome e os campos de cada evento. Comece com uma reação simples, como aumentar a pontuação ao receber um presente. Trate campos opcionais como ausentes quando o TikTok não os disponibilizar.

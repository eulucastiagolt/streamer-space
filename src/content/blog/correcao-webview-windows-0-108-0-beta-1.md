---
title: "0.108.0-beta.1 corrige a WebView do editor de overlays no Windows"
description: A atualização corrige os recursos do Chromium incluídos no pacote e recupera a abertura do Editor e do Preview quando a navegação inicial é interrompida.
publishedAt: 2026-12-07
cover: guia/imagens/widgets-obs.png
audio: blog/audio/correcao-webview-windows-0-108-0-beta-1.mp3
---

Depois da beta 0.107.0, publicamos a **0.108.0-beta.1** para corrigir falhas na abertura do **Editor** e do **Preview** de overlays no Windows. As duas janelas usam uma WebView baseada no Chromium para mostrar o conteúdo do overlay dentro do aplicativo. [Ver notas da correção no GitHub](https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.108.0-beta.1)

## O que mudou

O pacote do Windows passou a incluir corretamente os recursos do Chromium usados pelas duas janelas. Se a primeira navegação do Editor ou do Preview for interrompida, o app também tenta abrir o conteúdo novamente de forma automática.

## Como conferir no Windows

1. Na época, a correção foi publicada na **0.108.0-beta.1**. Hoje, baixe a [versão estável](../../download/) pelo site.
2. Abra o **Editor** de um overlay e depois clique em **Preview** para conferir se as duas janelas carregam.
3. Copie o link do mesmo overlay e confirme se ele abre em uma **Fonte de navegador** no OBS Studio.

Se uma das janelas ainda falhar, use **Reportar erro** no aplicativo e indique qual etapa falhou. Você pode revisar o diagnóstico e anexar uma captura antes de enviar. [Baixar a atualização](../../download/)

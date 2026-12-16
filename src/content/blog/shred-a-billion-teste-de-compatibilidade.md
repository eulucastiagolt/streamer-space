---
title: "Streamer Space e SHRED A BILLION: como testar a compatibilidade com presentes da LIVE"
description: Teste o efeito de GG no editor do SHRED A BILLION e veja como conferir se um presente da LIVE chegou ao jogo pelo Streamer Space.
publishedAt: 2026-12-16
author: Equipe Streamer Space
cover: blog/shred-a-billion-teste-de-compatibilidade/ShredABillion_Screenshot_01_Shredder_Feed.jpg
coverAlt: Em primeira pessoa, o jogador aponta uma ferramenta para os rolos vermelhos da trituradora azul e amarela enquanto fragmentos de papel voam.
---

Você pode testar o efeito de GG sem abrir uma LIVE. Para isso, comece na etapa 2. Se quiser acompanhar um presente real, primeiro confira a conta conectada. A compatibilidade entre o Streamer Space e o jogo ainda precisa ser confirmada.

## 1. Conecte a conta do TikTok ao Streamer Space

1. No Streamer Space para desktop, abra **OBS → Plataformas → Fontes → Editar @** e informe o @ da conta que vai transmitir.
2. Quando a LIVE estiver no ar, conecte o Streamer Space à transmissão dessa conta. Acompanhe o contador de presentes e a atividade recente.

<figure><img src="/blog/shred-a-billion-teste-de-compatibilidade/painel-da-live.png" alt="Painel da LIVE do Streamer Space com a conta desconectada, contador de presentes em zero e lista de atividade recente vazia." loading="lazy"><figcaption><em>Painel da LIVE em uma versão beta anterior do Streamer Space, com a opção de simular um presente. Os menus podem ter mudado desde essa versão.</em></figcaption></figure>

## Como conferir a ação de webhook no Streamer Space

Na partida de stream, consulte as opções do TikTok no próprio jogo. Se houver um endereço de webhook, copie o endereço completo sem exibi-lo na transmissão. **Só configure a ação se as instruções do jogo também indicarem o método e os dados aceitos.** Se essas informações não aparecerem, faça o teste local da etapa 3.

No Streamer Space, abra **Automações → Ações → Nova ação → Acionar webhook**. Confira os campos **URL do webhook** e **Método HTTP**. Compare os requisitos do jogo com as opções do aplicativo. O Streamer Space oferece GET sem corpo ou POST com um corpo JSON fixo de campos de texto. Se o jogo exigir outro formato, você não poderá adaptar o corpo nessa ação.

**A prévia da ação não envia uma requisição.** Para um receptor compatível, em **Eventos → Novo evento**, você pode escolher um presente específico, como **GG**, e vinculá-lo à ação ativa.

## 2. Abra o editor no SHRED A BILLION

1. Se você já tem uma partida de stream salva, selecione **Continuar partida de stream** no menu principal.
2. Dentro da partida, pressione **Esc** e escolha **Presentes do TikTok**.
3. No **Editor de presentes do TikTok**, abra **Presentes**. Use as setas de **Preset** para selecionar **Viewers vs Streamer** e clique em **Usar**.

Cada linha associa um evento a um efeito no cofre. Confira a linha de **GG**. Se ela indicar **−500.000 maços**, esse é o valor que deve sair do cofre a cada execução da regra.

## 3. Teste GG no editor

1. Espere o triturador terminar de processar os maços que já recebeu. Ele continua funcionando durante a pausa.
2. Anote a quantidade de maços no alto da tela. Na linha **GG**, clique em **Testar** uma vez.
3. Volte ao cofre e compare o contador com o valor inicial. Se havia 2 milhões de maços e a regra retirou 500 mil, devem restar 1,5 milhão.

Para experimentar o efeito inverso, clique em **+ Nova regra**. Em **Quando**, selecione **Presente** e clique em **Escolher** para selecionar **GG**. Em **Então**, escolha **Mais maços**, informe a quantidade e clique em **Testar esta regra**.

Antes de voltar à partida, deixe ativa somente a regra de GG que pretende usar. Na aba **Sandbox**, você também pode pausar os efeitos e limpar a fila antes de repetir o teste.

## 4. Como conferir se um GG da LIVE chegou ao jogo

**Testar** executa a regra no editor. Isso permite conferir o efeito sem receber um presente. Para verificar o caminho de um evento real, você precisa de um receptor compatível já configurado.

1. Aguarde um **GG espontâneo** na LIVE, sem simular presentes nem usar os botões de teste.
2. Confira se o Streamer Space registrou o GG e anote o horário.
3. Se o jogo mostrar uma confirmação de recebimento, compare o presente e o horário com o registro do Streamer Space.
4. Confira se o efeito corresponde à regra ativa para GG. Leve em conta outros eventos e o trabalho do triturador no mesmo intervalo.

**O contador sozinho não comprova a origem do efeito.** Se você só conseguir verificar o registro no Streamer Space e a mudança no cofre, ainda falta confirmar por qual caminho o evento chegou ao jogo.

Captura oficial de SHRED A BILLION disponibilizada pela [LightTriadGames](https://lighttriadgames.com/shred-a-billion) para cobertura editorial.

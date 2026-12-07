<article id="v0.109.0-beta.1">

<h2><a href="#v0.109.0-beta.1">v0.109.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <span class="latest-release">Última publicação</span> <time datetime="2026-12-07">07/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.109.0-beta.1">Ver no GitHub</a></p>

### Atualizações no Windows

- A edição instalada pelo instalador x64 pode baixar atualizações assinadas e aplicá-las pelo botão **Reiniciar e atualizar**. A instalação aguarda o fim da live e o fechamento do editor de overlays.
- Instale esta beta uma vez para receber futuras versões assinadas pelo aplicativo.

### Arch Linux

- O empacotador gera o pacote x86_64 e a receita para o AUR.

### Site

- No Windows, o botão **Comece grátis** da página inicial abre a seção de downloads, onde você pode escolher o pacote.

</article>

<article id="v0.108.0-beta.1">

<h2><a href="#v0.108.0-beta.1">v0.108.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-06">06/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.108.0-beta.1">Ver no GitHub</a></p>

### Editor de overlays no Windows

- Corrige o empacotamento dos recursos do Chromium usados pelo Editor e pelo Preview.
- Recupera a abertura automaticamente quando a navegação inicial é interrompida.

</article>

<article id="v0.107.0-beta.1">

<h2><a href="#v0.107.0-beta.1">v0.107.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-06">06/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.107.0-beta.1">Ver no GitHub</a></p>

### Chat TTS

- Ajuste a expressividade da voz e escolha como o narrador lê abreviações, caracteres especiais e links. Também é possível remover a formatação Markdown e HTML antes da leitura.
- Defina uma expressão para substituir palavras e frases bloqueadas. O narrador continua lendo o restante da mensagem e respeita a lista de exceções.

### Overlays e widgets

- No Windows e no Linux, ative o domínio local **overlay.streamerspace.com.br** em **Configurações** para copiar links de overlays sem número de porta. O registro pede permissão de administrador e requer a porta 80 livre. Abra os links no mesmo computador com o app aberto, inclusive na fonte de link do TikTok LIVE Studio no Windows.
- Use **Verificar novamente** para testar o domínio local ou **Registrar novamente** para restaurar a configuração quando houver falha no registro.
- A barra lateral de **Overlays** reúne atalhos para **Cenas**, **Widgets** e **Telas**, com visualização em lista ou grade.
- Os contadores de curtidas e espectadores permitem ocultar o título e ajustar separadamente as cores do título, do número e do ícone.
- A Lista de Presentes tem ajuste de cor de fundo no editor de overlays.
- Ao testar um alerta de tela, escolha entre a prévia e o overlay usado na transmissão.

### Biblioteca de mídia e alertas

- A biblioteca exibe áudios, GIFs, imagens e vídeos em cards. É possível ouvir áudios e abrir mídias para conferência.
- Alertas de tela aceitam GIFs e imagens estáticas como animação, com uma imagem de alerta separada.

### TikTok e automações

- O app recupera combos de presentes que ficam sem confirmação final do TikTok. Se a confirmação chegar depois, contabiliza apenas os presentes que ainda faltavam.
- A API de Eventos fornece um identificador para os presentes concluídos quando o TikTok não envia um identificador próprio.
- Crie vários blocos do mesmo evento, como **Presente**, com nomes, filtros e conexões independentes. É possível salvar um bloco de evento antes de conectá-lo. Os novos blocos ficam separados no editor para evitar sobreposição.
- Ligue uma saída a vários blocos, incluindo ações, condições e esperas. Para separar uma conexão existente, selecione-a e clique em **Mover para um novo evento**.
- Os fluxos acionados por novos seguidores podem ignorar repetições do mesmo perfil durante a live.
- Alertas de presentes consecutivos tocam sem intervalo padrão. Cada regra pode definir seu próprio intervalo.

### YouTube Music e pedidos de música

- O painel usa o tempo da faixa atual no YouTube Music, inclusive quando a janela do player continua contando o tempo entre faixas.
- O widget de pedidos mostra as próximas faixas e estima quando começam se o player estiver tocando. A prévia do editor usa pedidos de exemplo quando a fila está vazia.

### Diagnósticos e feedback

- Relate um erro pelo aplicativo, revise o diagnóstico antes de enviar e anexe uma captura de tela se precisar.
- O aplicativo oferece atalhos para consultar e copiar o log da execução atual ou abrir o formulário de feedback do site.

</article>

<article id="v0.95.4-beta.1">

<h2><a href="#v0.95.4-beta.1">v0.95.4-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-05">05/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.95.4-beta.1" aria-label="Ver v0.95.4-beta.1 no GitHub">Ver no GitHub</a></p>

### Atualizações

- O aplicativo consulta o catálogo do site oficial ao abrir e ao selecionar **Verificar atualizações**.
- Quando há uma nova versão, o aplicativo mostra a versão disponível e oferece um atalho para o site oficial.
- A Microsoft Store continua gerenciando as atualizações da edição instalada pela loja.

### Menu de perfil

- Os atalhos do menu abrem o Guia de Uso, o Blog, os Termos de Uso e a Política de Privacidade no site oficial.
- O rodapé do menu se ajusta para mostrar a versão completa do aplicativo na mesma linha dos links.

</article>

<article id="v0.94.2-beta.1">

<h2><a href="#v0.94.2-beta.1">v0.94.2-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-05">05/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.94.2-beta.1" aria-label="Ver v0.94.2-beta.1 no GitHub">Ver no GitHub</a></p>

### YouTube Music

- O painel abre o YouTube Music em uma janela própria. A fila, os pedidos manuais e os controles ficam disponíveis no player.
- Busque por título ou artista ao adicionar um pedido manual. A opção **Tocar agora** inicia o pedido selecionado e mantém a fila para continuar a reprodução.
- Use **Reiniciar fila** para começar de novo sem recuperar pedidos da fila anterior.

### TikTok e pontos

- A galeria permite baixar a imagem de um presente do TikTok.
- As telas **Usuários e pontos** e **Transações** exibem até 20 resultados por página.

### Desempenho

- A rolagem responde diretamente à roda do mouse, e a barra continua arrastável.
- O painel evita redesenhos quando os dados visíveis continuam iguais. A galeria reutiliza a busca enquanto você rola, e a lista de pontos carrega mais rápido em históricos longos.

</article>

<article id="v0.85.4-beta.1">

<h2><a href="#v0.85.4-beta.1">v0.85.4-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-04">04/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.85.4-beta.1" aria-label="Ver v0.85.4-beta.1 no GitHub">Ver no GitHub</a></p>

### TikTok

- A janela de login fecha quando o TikTok identifica a conta autenticada e o aplicativo confirma a sessão da WebView. No Linux, a janela e a verificação agora usam o mesmo armazenamento de cookies.
- A barra superior carrega o nome e o avatar salvos do perfil configurado ao iniciar. A atividade da live começa zerada e pode ser restaurada pelo botão do painel.
- A captura preserva comentários do lote inicial e tenta recuperar o texto quando o conector falha ao ler campos opcionais. Comandos de mensagens do lote inicial não são executados novamente.

### Overlays e widgets

- Cada chat de uma cena e o widget de Chat para OBS têm filtros próprios para mensagens, seguidores, compartilhamentos, presentes, assinaturas, baús, entradas e curtidas.

### Linux

- O AppImage beta consulta o arquivo `.zsync` da última prévia diretamente nas releases do GitHub.

</article>

<article id="v0.84.0-beta.1">

<h2><a href="#v0.84.0-beta.1">v0.84.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Janelas integradas

- As janelas do TikTok, YouTube Music, Spotify, editor e prévias de overlay passam a usar o Electrobun no Linux e no Windows, com integração pelo SDK Rust. O painel principal continua nativo.
- No Linux, a integração usa um modo de renderização compatível com mais configurações gráficas para evitar a janela vazia no login do TikTok. A página de login por QR Code foi verificada.
- As janelas integradas usam perfis próprios. Na primeira abertura após a atualização, pode ser necessário entrar novamente nas contas.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.83.0-beta.1">

<h2><a href="#v0.83.0-beta.1">v0.83.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-03">03/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.83.0-beta.1" aria-label="Ver v0.83.0-beta.1 no GitHub">Ver no GitHub</a></p>

### Pacotes de configurações

- Em **Configurações → Pacote de configurações**, exporte ou importe um arquivo `.tar.gz` com cenas, widgets, alertas, atalhos e fluxos, incluindo as posições dos blocos.
- O pacote leva os áudios, GIFs, imagens, vídeos, animações Lottie e vozes do narrador da biblioteca. Logins, pontos, histórico de lives e bancos de dados ficam na instalação local.
- A importação pede confirmação antes de substituir as configurações incluídas.

### Sessões de live

- O aplicativo abre com uma sessão nova, desconectada e com os contadores zerados.
- Use **Restaurar sessão anterior** no painel da live para recuperar os contadores e presentes da última live salva. A conexão ao TikTok é feita pelo botão **Conectar**.

### YouTube Music

- A aba **Fila** acompanha a fila do próprio YouTube Music. Se uma busca ou um envio falhar, os próximos pedidos continuam.
- **Limpar fila** remove as próximas faixas e mantém a atual tocando. **Reiniciar fila** também interrompe a reprodução. **Tocar agora e limpar fila** inicia a faixa escolhida e remove as demais da fila.
- Se o player permanecer pausado após receber um pedido, o aplicativo tenta iniciar a reprodução depois de dois segundos.

### Empacotamento

- Builds bem-sucedidos e o comando `bun run clean` removem pacotes antigos de Linux, Windows e macOS da pasta de saída.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.80.2-beta.1">

<h2><a href="#v0.80.2-beta.1">v0.80.2-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-03">03/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.80.2-beta.1" aria-label="Ver v0.80.2-beta.1 no GitHub">Ver no GitHub</a></p>

### Novas funcionalidades

- **TikTok em Configurações.** Salve o usuário da live em Configurações → TikTok. O botão Conectar usa o perfil salvo e leva à configuração com o campo em foco quando nenhum usuário foi definido. O painel mantém o status da conexão e as ações Conectar, Desconectar e Nova sessão.
- **Login integrado do TikTok.** No Linux e no Windows, entre por código QR ou por telefone e e-mail. O cartão de configurações detecta a sessão, exibe o nome de usuário quando disponível e oferece Sair do TikTok. Ao sair da sessão integrada, os botões de login voltam a aparecer.
- **Perfil na barra de título.** O menu reúne o perfil público do TikTok, solicitação de recursos, guias e suporte. Os dados do perfil são armazenados localmente e atualizados a cada hora. Os vídeos recentes ficam no banco local para uso futuro.
- **Song Requests no OBS.** Mostre a faixa atual e a fila de pedidos, com capa, artista, autor do pedido e previsão de início quando disponível. Escolha entre 1 e 30 cards. Use o widget por URL própria ou como camada de uma cena.
- **Feedback pelo site.** Copie o log da execução atual no aplicativo, revise o trecho que deseja compartilhar e cole-o no formulário do site. A equipe recebe o relato e o arquivo de log anexado.
- **Diagnósticos de falhas.** O envio automático de relatórios vem ativado por padrão e respeita a preferência já salva. Em Configurações, desative-o para revisar cada relatório e decidir se quer enviá-lo. Na revisão, é possível acrescentar detalhes e anexar uma captura da janela.

### Melhorias na interface

- As configurações têm busca e grupos para versão, diagnósticos, preferências do aplicativo, servidor local e manutenção dos bancos de dados.
- O menu do perfil usa rótulos em português do Brasil. Solicitação de Recurso abre o Feedbackland, e Suporte abre o formulário do Streamer Space.
- A atividade recente exibe mensagens em ordem cronológica, com rolagem própria e um atalho para voltar às mais recentes.
- As barras de rolagem flutuam sobre o conteúdo e desaparecem após um breve período de inatividade. A rolagem com a roda do mouse usa transições suaves.
- Os indicadores de carregamento são animados. Os controles de marcar e desmarcar no aplicativo e no editor de overlays aparecem como switches.

### Correções

- O menu de perfil abre alinhado ao próprio botão e mantém as ações acessíveis.
- O aviso de segunda janela orienta como continuar na nova janela ou voltar à que já estava aberta.
- Os estados do cartão de login correspondem à sessão do TikTok na janela integrada. Sair encerra essa sessão e permite entrar novamente pelo aplicativo.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.80.1-beta.1">

<h2><a href="#v0.80.1-beta.1">v0.80.1-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Melhorias

- As opções de marcar e desmarcar da interface nativa, dos painéis de configuração e do editor de overlays agora aparecem como switches. Os controles continuam apresentando as preferências salvas.

</article>

<article id="v0.80.0-beta.1">

<h2><a href="#v0.80.0-beta.1">v0.80.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- Em Configurações → TikTok, salve o usuário da live e acesse o login integrado por código QR ou telefone e e-mail no Linux e no Windows.
- No painel da live, Conectar usa o perfil salvo e abre as configurações do TikTok quando o usuário ainda precisa ser definido.
- A prévia de atividade usa mensagens em ordem cronológica, com rolagem própria e um botão para voltar aos eventos mais recentes.

</article>

<article id="v0.79.2-beta.1">

<h2><a href="#v0.79.2-beta.1">v0.79.2-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Melhorias

- As barras de rolagem da interface nativa flutuam sobre o conteúdo e desaparecem após um breve período de inatividade. Aproximar o ponteiro da borda revela a barra para clicar ou arrastar.
- A rolagem com a roda do mouse suaviza a transição entre posições. Os gestos do touchpad continuam seguindo o movimento dos dedos.

</article>

<article id="v0.79.1-beta.1">

<h2><a href="#v0.79.1-beta.1">v0.79.1-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Melhorias

- As configurações têm busca e agrupam as preferências do aplicativo, a versão, os relatórios de erro e a manutenção dos bancos de dados.
- As áreas roláveis da interface nativa exibem barras quando o conteúdo ultrapassa o espaço disponível. É possível clicar na barra ou arrastar o indicador.
- Um spinner animado indica carregamentos e operações em andamento. Downloads de voz com progresso disponível continuam mostrando a porcentagem.
- Os relatórios automáticos, fluxos e alertas de som usam switches para ligar ou desligar cada preferência.

</article>

<article id="v0.79.0-beta.1">

<h2><a href="#v0.79.0-beta.1">v0.79.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Melhorias

- As configurações têm busca e agrupam as preferências do aplicativo, a versão, os relatórios de erro e a manutenção dos bancos de dados.
- As áreas roláveis da interface nativa exibem barras quando o conteúdo ultrapassa o espaço disponível. É possível clicar na barra ou arrastar o indicador.
- Um spinner animado indica carregamentos e operações em andamento. Downloads de voz com progresso disponível continuam mostrando a porcentagem.
- Os relatórios automáticos, fluxos e alertas de som usam switches para ligar ou desligar cada preferência.

</article>

<article id="v0.78.2-beta.1">

<h2><a href="#v0.78.2-beta.1">v0.78.2-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- O menu da barra de título reúne o perfil do TikTok, o idioma do aplicativo, a conexão com o TikTok, a solicitação de recursos pelo Feedbackland, os guias, o suporte e a opção de fechar o aplicativo.
- O botão Meu perfil abre os dados públicos do perfil. No Linux e no Windows, o botão Conectar Conta do TikTok abre o login integrado.

### Correções

- O menu de perfil, o submenu de suporte e o rodapé agora usam rótulos em português do Brasil.
- Os avisos de feedback e diagnóstico informam que a equipe receberá os relatos e os anexos enviados.

</article>

<article id="v0.78.1-beta.1">

<h2><a href="#v0.78.1-beta.1">v0.78.1-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- O menu da barra de título reúne o perfil do TikTok, o idioma do aplicativo, a conexão com o TikTok, a solicitação de recursos pelo Feedbackland, os guias, o suporte e a opção de fechar o aplicativo.
- O botão Meu perfil abre os dados públicos do perfil. No Linux e no Windows, o botão Conectar Conta do TikTok abre o login integrado.

### Correções

- O menu de perfil, o submenu de suporte e o rodapé agora usam rótulos em português do Brasil.

</article>

<article id="v0.78.0-beta.1">

<h2><a href="#v0.78.0-beta.1">v0.78.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- O menu da barra de título reúne o perfil do TikTok, o idioma do aplicativo, a conexão com o TikTok, a solicitação de recursos pelo Feedbackland, os guias, o suporte e a opção de fechar o aplicativo.
- O botão My Profile abre os dados públicos do perfil. No Linux e no Windows, o botão Conectar Conta do TikTok abre o login integrado.

</article>

<article id="v0.77.1-beta.1">

<h2><a href="#v0.77.1-beta.1">v0.77.1-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- **Feedback pelo site.** O botão de feedback abre uma tela com o log da execução atual, seleção de texto, cópia e acesso ao formulário do Streamer Space. Você pode revisar e colar o trecho relevante para enviá-lo como arquivo.
- **Relatórios de erro.** Algumas falhas de conexão, carregamento e inicialização geram diagnósticos. Você pode revisar o título, a descrição, a área do aplicativo e o arquivo de log antes de enviar. O relatório também permite adicionar contexto e anexar uma captura da janela.
- **Envio automático de diagnósticos.** O envio vem ativado por padrão. O arquivo contém horário, nível e componente dos eventos recentes e chega à equipe pelo Discord. Em Configurações, desative a opção se preferir revisar cada relatório antes de enviar. As preferências já salvas são respeitadas.

### Correções

- O menu do TikTok abre alinhado ao perfil e mantém os botões de ação visíveis. Os vídeos recentes ficam armazenados no banco local para uso futuro.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.77.0-beta.2">

<h2><a href="#v0.77.0-beta.2">v0.77.0-beta.2</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- **Feedback pelo site.** O botão de feedback abre uma tela com o log da execução atual, seleção de texto, cópia e acesso ao formulário do Streamer Space. Você pode revisar e colar o trecho relevante para enviá-lo como arquivo.
- **Relatórios de erro.** Algumas falhas de conexão, carregamento e inicialização geram diagnósticos. Você pode revisar o título, a descrição, a área do aplicativo e o arquivo de log antes de enviar. O relatório também permite adicionar contexto e anexar uma captura da janela.
- **Envio automático de diagnósticos.** O envio vem ativado por padrão. O arquivo contém horário, nível e componente dos eventos recentes e chega à equipe pelo Discord. Em Configurações, desative a opção se preferir revisar cada relatório antes de enviar. As preferências já salvas são respeitadas.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.77.0-beta.1">

<h2><a href="#v0.77.0-beta.1">v0.77.0-beta.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- **Feedback pelo site.** O botão de feedback abre uma tela com o log da execução atual, seleção de texto, cópia e acesso ao formulário do Streamer Space. Você pode revisar e colar o trecho relevante para enviá-lo como arquivo.
- **Relatórios de erro.** Algumas falhas de conexão, carregamento e inicialização geram diagnósticos. Você pode revisar o título, a descrição, a área do aplicativo e o arquivo de log antes de enviar. O relatório também permite adicionar contexto e anexar uma captura da janela.
- **Envio automático opcional.** Nas configurações, você pode autorizar o envio de diagnósticos à equipe pelo Discord. O arquivo automático contém horário, nível e componente dos eventos recentes. A opção vem desativada.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.76.0-beta.7">

<h2><a href="#v0.76.0-beta.7">v0.76.0-beta.7</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- **Perfil do TikTok na barra de título.** Ao lado de Enviar feedback, abra o perfil usado no painel da live para ver avatar, nome, @usuário, biografia, estado da conexão e vídeos recentes. Os dados públicos ficam salvos no banco local e são atualizados a cada hora.
- **Song Requests no OBS.** Exiba a faixa atual e as próximas músicas, com artista, capa, quem pediu e previsão de início quando disponível. O widget aceita de 1 a 30 cards e pode ser usado por URL ou como camada de uma cena.
- **Login integrado do TikTok.** Ao conectar uma live sem uma sessão na janela integrada, o aplicativo oferece login por telefone ou e-mail e por código QR no Linux e no Windows.

### Melhorias

- O aviso de segunda janela tem título centralizado e orienta como continuar nesta janela ou voltar à que já está aberta.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.76.0-beta.6">

<h2><a href="#v0.76.0-beta.6">v0.76.0-beta.6</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Novas funcionalidades

- **Song Requests no OBS.** Mostre a faixa atual e as próximas músicas no mesmo widget, com capa, artista, nome de quem fez o pedido e tempo estimado quando a duração está disponível. Escolha de 1 a 30 cards nas configurações. O widget tem uma URL própria e também pode ser adicionado às cenas.
- **Login integrado do TikTok.** Ao conectar uma live sem uma sessão do TikTok na janela integrada, o Streamer Space oferece login por telefone ou e-mail e por código QR no Linux e no Windows.

### Melhorias

- O aviso de segunda janela tem título centralizado e indica como continuar nesta janela ou voltar à que já está aberta.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.76.0-beta.5">

<h2><a href="#v0.76.0-beta.5">v0.76.0-beta.5</a></h2>

<p class="release-meta"><span class="release-status">Beta</span></p>

### Melhorias

- Ao conectar uma live sem uma sessão do TikTok na janela integrada, o Streamer Space oferece login por telefone ou e-mail e por código QR. O aviso está disponível no Linux e no Windows.
- O aviso de segunda janela tem título centralizado e indica como continuar nesta janela ou voltar à que já está aberta.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.76.0-beta.4">

<h2><a href="#v0.76.0-beta.4">v0.76.0-beta.4</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-03">03/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.76.0-beta.4" aria-label="Ver v0.76.0-beta.4 no GitHub">Ver no GitHub</a></p>

### O que mudou desde a beta 3

- **Notas de versão públicas.** Os lançamentos passam a trazer as mudanças e os créditos na própria página de download do GitHub.
- **Identificação dos pacotes Linux.** Incluídos os metadados AppStream para ferramentas compatíveis identificarem o aplicativo pelo nome e pela descrição.

### Novidades da linha 0.76

Resumo das mudanças desde a versão 0.75.0.

### Novas funcionalidades

- **Versão e atualizações no aplicativo.** A barra de título identifica a edição beta. Em Configurações, o card de versão mostra o canal, a versão instalada e a atualização disponível, com um atalho para o download.
- **Avisos de atualização.** O aviso fica visível até ser fechado e volta na próxima abertura. Você também pode ignorar uma versão específica em Configurações e voltar a receber o aviso quando quiser.
- **Feedback integrado.** Envie uma sugestão ou relate um bug pela barra de título, pelas Configurações ou pelo painel quando houver um erro de conexão. O formulário envia o assunto e a descrição à equipe pelo Discord e inclui automaticamente a versão do app e o sistema operacional.

### Melhorias

- **Controle entre janelas.** Ao abrir uma segunda janela, a primeira continua no controle. A nova fica bloqueada até você decidir se quer assumir o controle ou fechá-la. Após a transferência, a janela anterior pode ser fechada sem encerrar o servidor local que atende a nova.
- **Canais estável e beta.** O site permite escolher entre baixar a versão estável e experimentar a prévia. A lista de versões no formulário de feedback também inclui as betas.
- **Atualizações do AppImage.** Os pacotes Linux incluem metadados `.zsync` para gerenciadores compatíveis consultarem e baixarem atualizações do canal correspondente.

### Correções

- Corrigida a verificação de inicialização do servidor incluído nos pacotes macOS.
- Corrigida a geração do arquivo `.zsync` ao lado do AppImage para que ele seja publicado junto com o pacote.
- Ajustado o versionamento dos instaladores e pacotes para aceitar versões beta mantendo a ordem correta de atualização no Debian e no RPM.

### Pacotes

Windows e Linux estão disponíveis para x64. No macOS há pacotes para Apple Silicon e Intel, em formato DMG e ZIP. Os pacotes macOS são experimentais e usam assinatura ad hoc.

### Contribuições

- Desenvolvimento e manutenção por [Lucas Tiago (@eulucastiagolt)](https://github.com/eulucastiagolt).

</article>

<article id="v0.76.0-beta.3">

<h2><a href="#v0.76.0-beta.3">v0.76.0-beta.3</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-03">03/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.76.0-beta.3" aria-label="Ver v0.76.0-beta.3 no GitHub">Ver no GitHub</a></p>

Pacotes do Streamer Space Desktop 0.76.0-beta.3 para Windows e Linux x64 e macOS com Apple Silicon ou Intel. Os pacotes macOS são experimentais e usam assinatura ad hoc.

</article>

<article id="v0.75.0">

<h2><a href="#v0.75.0">v0.75.0</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-03">03/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.75.0" aria-label="Ver v0.75.0 no GitHub">Ver no GitHub</a></p>

Pacotes do Streamer Space Desktop 0.75.0 para Windows e Linux x64 e macOS com Apple Silicon ou Intel. Os pacotes macOS são experimentais e usam assinatura ad hoc.

</article>

<article id="v0.72.1">

<h2><a href="#v0.72.1">v0.72.1</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-02">02/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.72.1" aria-label="Ver v0.72.1 no GitHub">Ver no GitHub</a></p>

Pacotes do Streamer Space Desktop 0.72.1 para Windows e Linux x64 e macOS com Apple Silicon. O pacote macOS é experimental e usa assinatura ad hoc.

</article>

<article id="v0.71.0">

<h2><a href="#v0.71.0">v0.71.0</a></h2>

<p class="release-meta"><span class="release-status">Beta</span> <time datetime="2026-12-02">02/12/2026</time> <a href="https://github.com/eulucastiagolt/streamer-space/releases/tag/v0.71.0" aria-label="Ver v0.71.0 no GitHub">Ver no GitHub</a></p>

Pacotes do Streamer Space Desktop 0.71.0 para Windows e Linux x64.

</article>

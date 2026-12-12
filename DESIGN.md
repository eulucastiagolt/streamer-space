---
name: Streamer Space Liquid Glass
colors:
  primary: "#FF843C"
  secondary: "#8B5CF6"
  violet: "#B698FF"
  success: "#84E5A5"
  warning: "#FFCC70"
  danger: "#FF919E"
  background: "#101013"
  surface: "#18181D"
  panel: "#1D1D23"
  text: "#F8F7FA"
  neutral: "#BAB8C2"
typography:
  h1:
    fontFamily: Poppins
    fontSize: clamp(2rem, 5vw, 4rem)
  body-md:
    fontFamily: Inter
    fontSize: 1rem
  label-caps:
    fontFamily: JetBrains Mono
    fontSize: 0.75rem
rounded:
  sm: 9px
  md: 12px
  lg: 20px
  pill: 999px
spacing:
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
---

# Streamer Space · Liquid Glass

Mostre o que o streamer pode fazer durante a live antes de pedir o download. A [página em português do TikFinity](https://tikfinity.com/pt/) orienta a sequência de navegação, ação e demonstração. Preserve a marca e os exemplos do Streamer Space.

## Fundamentos

Use os tokens existentes em src/styles/site.css. Primary corresponde a --accent, neutral a --muted e success a --green. Reserve secondary para luz difusa e --violet para detalhes sobre fundo escuro. Use --background para texto sobre laranja.

Use Poppins 700 em títulos com entrelinha 1,1 e Inter 400/600 em texto e controles com entrelinha 1,5. Reserve a mono para versões e números. Use a escala 12/14/16/20/24/32 px e o título fluido do cabeçalho YAML. Distribua elementos em múltiplos de 4 px, com 8 px entre ícone e texto, 16 px entre cartões e 24 px de respiro interno. Reduza o respiro para 16 px no celular.

## Cards e painéis

Siga os cards do Estúdio de Overlays. Use --card-radius (12 px), --card-border (1 px sólido em --line) e --surface, sem sombras ou reflexos nas bordas. Reserve o raio de 9 px para amostras internas. Destaque planos com rótulos e ícones, mantendo o contorno neutro.

Em Minha Conta, use o gradiente violeta discreto do Estúdio no canto superior direito. Aplique vidro a 70% de opacidade somente nos painéis externos. Mantenha os cards internos opacos.

```css
:root {
  --glass-fill: rgb(24 24 29 / 70%);
  --glass-filter: blur(18px) saturate(135%);
}
.glass {
  background: var(--surface);
  border: var(--card-border);
  border-radius: var(--card-radius);
}
@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
  .glass {
    background: var(--glass-fill);
    -webkit-backdrop-filter: var(--glass-filter);
    backdrop-filter: var(--glass-filter);
  }
}
@media (prefers-reduced-transparency: reduce), (forced-colors: active) {
  .glass {
    background: var(--surface);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    box-shadow: none;
  }
}
```

## Componentes

- **Cabeçalho** — Em .site-header, use uma única faixa de vidro com marca, recursos, FAQ, idioma e conta. Destaque o download em cápsula. Quando os itens deixarem de caber, agrupe os links em menu com aria-expanded. Escape fecha e devolve o foco ao botão.
- **Abertura** — Em .hero, combine benefício, frase curta, ação principal e link “Ver recursos”. Mostre .app-window com moldura de 28 px e interior opaco. Abaixo de 768 px, disponha a prévia após as ações. Identifique dados simulados com “Exemplo de live”.
- **Recursos** — Use .widget-card com demonstração em .widget-stage, título de 20 px e uma frase de uso. Exiba três colunas a partir de 1024 px, duas a partir de 768 px e uma abaixo disso. Se faltar mídia, mantenha o exemplo em texto. Não sinalize clique em cartão estático.
- **Planos e downloads** — Exiba preço e período juntos, ou plataforma e versão juntos. Destaque uma opção recomendada com rótulo e ícone. Mantenha formatos alternativos acessíveis. Se a versão falhar, mostre mensagem e ação “Tentar novamente”.
- **FAQ** — Use details e summary com pergunta à esquerda e indicador à direita. Permita quebra de linha e abertura por Enter ou Espaço. Use divisórias simples dentro de uma superfície.
- **Conta** — Em LoginDialog, use fundo escurecido e painel opaco com campos de raio 12 px. Mantenha o foco no diálogo aberto e restaure-o ao fechar. Associe erros aos campos via aria-describedby.

## Estados e acessibilidade

A ação principal usa --accent e passa a --accent-hover no hover. A secundária usa --panel e contorno visível. Ao pressionar, reduza a sombra. Use transições de 160 ms só em cor e sombra e remova-as com prefers-reduced-motion. No carregamento, indique aria-busy, anuncie o progresso e bloqueie envios duplicados. Explique indisponibilidade em texto próximo ao botão desabilitado.

Garanta alvos de 44 × 44 px, foco de 2 px com afastamento de 4 px e contraste de 3:1 contra a área adjacente. Exija 4,5:1 para texto comum e 3:1 para texto grande e limites essenciais de controles. Teste sobre o ponto mais claro do halo. A borda decorativa do vidro é insuficiente para identificar campos.

## Conteúdo e migração

Prefira “Baixar para Windows” e “Veja como configurar alertas”. Evite “Clique aqui”, urgência artificial e contadores sem fonte. Permita que rótulos traduzidos ocupem duas linhas.

Ao migrar, substitua primeiro os tokens antigos de magenta e Jost. Aplique o vidro ao cabeçalho e à moldura da prévia antes de revisar cartões individuais. Evite filtros aninhados, blur animado e texto sobre capturas sem proteção.

## Revisão

- [ ] Conferir 320, 768 e 1440 px e zoom de 200% sem corte de ações ou rolagem horizontal.
- [ ] Percorrer menus, idioma, login, FAQ e downloads com teclado e toque.
- [ ] Medir contraste com e sem filtro e testar redução de movimento e transparência.
- [ ] Simular erro, carregamento, ausência de dados e rótulos longos.
- [ ] Conferir que os dois arquivos DESIGN.md são idênticos.

import React, { useEffect, useState } from 'react';

import 'highlight.js/styles/github-dark.css';

type TextEditorPanelProps = {
  type: 'json' | 'html';
  value: string;
};
export default function HighlightedCodePanel({ type, value }: TextEditorPanelProps) {
  const [code, setCode] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setCode(null);
    import('./highlighters').then(module => module[type](value)).then(result => {
      if (current) setCode(result);
    }).catch(() => {
      if (current) setCode('');
    });
    return () => { current = false; };
  }, [value, type]);

  if (code === '') return <pre>{value}</pre>;
  if (code === null) {
    return null;
  }

  return (
    <pre
      style={{ margin: 0, padding: 16 }}
      dangerouslySetInnerHTML={{ __html: code }}
      onClick={(ev) => {
        const s = window.getSelection();
        if (s === null) {
          return;
        }
        s.selectAllChildren(ev.currentTarget);
      }}
    />
  );
}

import HighlightedCodePanel from './helper/HighlightedCodePanel';

export default function HtmlPanel({ code }: { code: string }) {
  return <HighlightedCodePanel type="html" value={code} />;
}

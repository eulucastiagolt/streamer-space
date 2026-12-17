import { parseWaypoint } from '../../../../../lib/waypoint-document';

export default function validateTextAreaValue(value: string) {
  try {
    return { data: parseWaypoint(value, false), error: undefined };
  } catch (error) {
    return { error: error instanceof SyntaxError ? 'JSON inválido.' : 'Confira a estrutura e os links dos blocos.', data: undefined };
  }
}

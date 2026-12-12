/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   liveJson.ts                                        :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/12 01:41:09 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 01:41:09 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

const INTEGER_TOKEN = /^-?(?:0|[1-9]\d*)$/;

const SUPPORTS_REVIVER_SOURCE = (() => {
  let source: unknown;
  JSON.parse('9007199254740993', (_key, value, context?: { source?: unknown }) => {
    source = context?.source;
    return value;
  });
  return typeof source === 'string';
})();

export function parseLiveJson(text: string): unknown {
  if (!SUPPORTS_REVIVER_SOURCE) {
    // Caveat: runtimes without JSON.parse reviver context lose unsafe integer digits,
    // as plain JSON.parse does, because no dependency or JSON parser can recover them.
    return JSON.parse(text);
  }
  return JSON.parse(text, (_key, value, context?: { source?: unknown }) => {
    // The reviver runs once per value, so the common cases leave before any text work.
    if (typeof value !== 'number' || !Number.isInteger(value) || Number.isSafeInteger(value)) return value;
    const source = context?.source;
    return typeof source === 'string' && INTEGER_TOKEN.test(source) ? source : value;
  });
}

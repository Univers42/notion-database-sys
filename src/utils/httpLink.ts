/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   httpLink.ts                                        :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*                                                +#+#+#+#+#+   +#+           */
/*   Created: 2026/12/16 00:00:00 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/16 00:00:00 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

/** `text` as an http(s) URL, or null. A link someone typed or another collaborator stored is
 *  shown and opened only as one: no `javascript:`, `data:` or `file:` reaches an `href`. */
export function httpLink(text: string): string | null {
  try {
    const url = new URL(text.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

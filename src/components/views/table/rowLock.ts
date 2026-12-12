/* ************************************************************************** */
/*                                                                            */
/*                                                        :::      ::::::::   */
/*   rowLock.ts                                         :+:      :+:    :+:   */
/*                                                    +:+ +:+         +:+     */
/*   By: dlesieur <dlesieur@student.42.fr>          +#+  +:+       +#+        */
/*   Created: 2026/12/12 15:52:53 by dlesieur          #+#    #+#             */
/*   Updated: 2026/12/12 15:52:53 by dlesieur         ###   ########.fr       */
/*                                                                            */
/* ************************************************************************** */

export type RowLockPredicate = ((pageId: string) => boolean) | undefined;

export function isRowLocked(pageId: string, predicate?: RowLockPredicate): boolean {
  return predicate?.(pageId) === true;
}

export function canEditRow(pageId: string, predicate?: RowLockPredicate): boolean {
  return !isRowLocked(pageId, predicate);
}

export function canCreateSubItem(pageId: string, predicate?: RowLockPredicate): boolean {
  return canEditRow(pageId, predicate);
}

export function rowMenuItems(pageId: string, predicate?: RowLockPredicate): readonly string[] {
  return isRowLocked(pageId, predicate) ? ['Open page'] : ['Open page', 'Duplicate', 'Delete'];
}

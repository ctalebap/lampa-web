// The bundled address list (data/addresses.tsv), imported as text (wrangler.toml [[rules]]).
import tsv from '../../data/addresses.tsv';
import { AddressBook } from './book';

let book: AddressBook | null = null;

/** Parsed once per Worker instance. */
export function bundledAddressBook(): AddressBook {
  return (book ??= AddressBook.decode(tsv));
}

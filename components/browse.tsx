"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CATEGORIES, type Category, type Listed } from "@/lib/categories";

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function Browse() {
  const [products, setProducts] = useState<Listed[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [category, setCategory] = useState<Category | null>(null);
  const [filter, setFilter] = useState("");

  function load() {
    setFailed(false);
    fetch("/api/browse")
      .then((response) => { if (!response.ok) throw new Error(`Browsing answered ${response.status}`); return response.json(); })
      .then(({ products }: { products: Listed[] }) => setProducts(products))
      .catch(() => setFailed(true));
  }
  useEffect(load, []);

  const words = plain(filter).split(/\s+/).filter(Boolean);
  const found = (products ?? []).filter(({ name, brand }) => words.every((word) => plain(`${brand ?? ""} ${name}`).includes(word)));
  const count = (key: Category) => found.filter((product) => product.category === key).length;
  const shown = category ? found.filter((product) => product.category === category) : found;
  const groups = (Object.keys(CATEGORIES) as Category[]).filter((key) => (products ?? []).some((product) => product.category === key));

  return (
    <main className="browse">
      <header>
        <h1>No chametz found</h1>
        <Link className="button quiet small" href="/">Scan</Link>
      </header>
      <p className="notice">These ingredient lists show no chametz. That doesn&apos;t make a product kosher for Passover, so look for a Passover certification on the package.</p>

      {failed && (
        <div className="row"><p>The products couldn&apos;t be loaded.</p><button onClick={load}>Try again</button></div>
      )}
      {!products && !failed && <p className="meta" role="status">Loading…</p>}
      {products && (
        <>
          <input type="search" aria-label="Filter by name" placeholder="Filter by name" value={filter} onChange={(event) => setFilter(event.target.value)} />
          <div className="chips" role="group" aria-label="Category">
            <button aria-pressed={category === null} onClick={() => setCategory(null)}>All {found.length}</button>
            {groups.map((key) => (
              <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>{CATEGORIES[key]} {count(key)}</button>
            ))}
          </div>
          {shown.length === 0 ? <p role="status">No products here yet. Scan one, and it is added if no chametz is found.</p> : (
            <ul className="products">
              {shown.map(({ barcode, name, brand, extracts }) => (
                <li key={barcode}>
                  <Link href={`/?code=${barcode}`}>
                    <span>{name}{brand && <small>{brand}</small>}</span>
                    {extracts && <span className="tag unknown">Has extracts</span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="meta">The list grows as people look products up. Products are left out if they were only matched by name, or if their ingredients mention wheat, barley, rye, oats or spelt. Extracts commonly contain alcohol, so check those case by case. Open a product to see its ingredients, and compare them with the package.</p>
        </>
      )}
    </main>
  );
}

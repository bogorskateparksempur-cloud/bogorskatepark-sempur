// Reference consumer of the POS read models. This is what a cashier terminal needs from CORE to show a sellable
// catalogue, written strictly against get_pos_integration_contract().read_models and with the two rules the
// contract implies for ANY consumer: paginate with a stable order (the API caps responses at max-rows) and never
// trust a cached price/total over the server's amount_due.
//
// The BCM POS repository has its own implementation and tests it separately; this copy lets CORE verify, from the
// provider side, that what it publishes is sufficient and correct.

export const JAKARTA_DATE = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

/** Reads every row of a query by pages. `buildQuery()` must return a fresh builder with a STABLE, UNIQUE order. */
export async function fetchAll(buildQuery, pageSize = 500) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await buildQuery().range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < pageSize) return rows;
  }
}

export async function readCatalog(client) {
  const [outlets, brands, products, variants, prices, contracts] = await Promise.all([
    fetchAll(() => client.from('outlets').select('id,name,code,is_active').eq('is_active', true).order('name').order('id')),
    fetchAll(() => client.from('brands').select('id,name,brand_code,is_active').eq('is_active', true).order('id')),
    fetchAll(() => client.from('products').select('id,product_name,category,brand_id,is_active').eq('is_active', true).order('id')),
    fetchAll(() => client.from('product_variants').select('id,sku,barcode,variant_name,product_id,brand_id,is_active').eq('is_active', true).order('id')),
    fetchAll(() => client.from('product_prices').select('variant_id,selling_price,effective_from,effective_until').order('effective_from', { ascending: false }).order('id')),
    fetchAll(() => client.from('brand_contracts').select('brand_id,status,starts_on,ends_on').eq('status', 'active').order('brand_id').order('starts_on'))
  ]);
  return { outlets, brands, products, variants, prices, contracts };
}

export async function readStock(client, outletId) {
  return fetchAll(() => client.from('sellable_inventory_balances').select('variant_id,outlet_id,available_qty').eq('outlet_id', outletId).order('variant_id'));
}

/** The price a terminal would show at `now` (ms since epoch): newest row already in effect and not ended. */
export function activePriceFor(prices, variantId, now = Date.now()) {
  return prices.find(
    (price) =>
      price.variant_id === variantId &&
      new Date(price.effective_from).getTime() <= now &&
      (!price.effective_until || new Date(price.effective_until).getTime() > now)
  );
}

/** Variants a terminal would list as sellable: active product + active brand + a valid contract today. */
export function sellableVariants(catalog, now = Date.now()) {
  const today = JAKARTA_DATE(new Date(now));
  const brands = new Map(catalog.brands.map((brand) => [brand.id, brand.name]));
  const products = new Map(catalog.products.map((product) => [product.id, product]));
  const contracted = new Set(catalog.contracts.filter((c) => c.starts_on <= today && (!c.ends_on || c.ends_on >= today)).map((c) => c.brand_id));
  return catalog.variants.flatMap((variant) => {
    const product = products.get(variant.product_id);
    if (!product || !contracted.has(variant.brand_id) || !brands.has(variant.brand_id)) return [];
    return [{ ...variant, product_name: product.product_name, category: product.category, brand_name: brands.get(variant.brand_id) }];
  });
}

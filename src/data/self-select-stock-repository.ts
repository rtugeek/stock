import type { Stock } from '@/model/Stock'
import { getStockKey, type StockHoldings, type StockIdentity } from '@/model/stock-identity'
import localforage from 'localforage'

const storage = localforage.createInstance({ name: 'selfSelectStock-v2' })

class SelfSelectStockRepository {
  private pending: Promise<unknown> = Promise.resolve()

  // Serialize read-modify-write operations so quick edits to separate holding fields do not race.
  private run<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      await this.migrateLegacyKeys()
      return operation()
    })
    this.pending = result.catch(() => {})
    return result
  }

  private async migrateLegacyKeys(): Promise<void> {
    for (const key of await storage.keys()) {
      const stock = await storage.getItem<Stock>(key)
      if (!stock) continue
      const identity = getStockKey(stock)
      if (key === identity) continue
      // A previous interrupted migration or another window may already have a newer copy.
      if (!await storage.getItem(identity)) await storage.setItem(identity, stock)
      // Keep the old record if the write failed, so the next read can retry safely.
      await storage.removeItem(key)
    }
  }

  private async readAll(): Promise<Stock[]> {
    const items = await Promise.all((await storage.keys()).map(key => storage.getItem<Stock>(key)))
    return items.filter((stock): stock is Stock => stock !== null)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
  }

  save(stock: Stock): Promise<void> {
    return this.run(async () => {
      const key = getStockKey(stock)
      const existing = await storage.getItem<Stock>(key)
      const sortOrder = existing?.sortOrder ?? stock.sortOrder
        ?? Math.max(0, ...(await this.readAll()).map(item => item.sortOrder ?? 0)) + 1
      await storage.setItem(key, { ...existing, ...stock, sortOrder })
    })
  }

  updateHolding(identity: StockIdentity, holdings: StockHoldings): Promise<void> {
    return this.run(async () => {
      if (Object.values(holdings).some(value => value !== undefined && (!Number.isFinite(value) || value < 0))) {
        throw new Error('持仓价和份额必须是非负数')
      }
      const key = getStockKey(identity)
      const existing = await storage.getItem<Stock>(key)
      if (!existing) throw new Error('该证券已从自选中删除')
      await storage.setItem(key, { ...existing, ...holdings })
    })
  }

  saveOrder(stocks: Stock[]): Promise<void> {
    return this.run(async () => {
      for (const [sortOrder, stock] of stocks.entries()) {
        const key = getStockKey(stock)
        const existing = await storage.getItem<Stock>(key)
        // Sorting an older view must not overwrite newer holdings or resurrect a deleted item.
        if (existing) await storage.setItem(key, { ...existing, sortOrder })
      }
    })
  }

  all(): Promise<Stock[]> {
    return this.run(() => this.readAll())
  }

  remove(identity: StockIdentity): Promise<void> {
    return this.run(() => storage.removeItem(getStockKey(identity)))
  }

  clear(): Promise<void> {
    return this.run(() => storage.clear())
  }
}

export const selfSelectStockRepository = new SelfSelectStockRepository()

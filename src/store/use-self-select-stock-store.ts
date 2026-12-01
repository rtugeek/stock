import { create } from 'zustand'
import type { Stock } from '@/model/Stock'
import type { StockType } from '@/model/Stock'
import type { StockHoldings, StockIdentity } from '@/model/stock-identity'
import { selfSelectStockRepository } from '@/data/self-select-stock-repository'

interface BroadcastEvent {
  event: 'save' | 'saveOrder' | 'delete' | 'clear'
  payload: any
}

interface SelfSelectStockState {
  stocks: Stock[]
  loading: boolean
  loadAll: () => Promise<void>
  saveStock: (stock: Stock) => Promise<void>
  saveOrder: (stocks: Stock[]) => Promise<void>
  updateHolding: (stock: StockIdentity, holdings: StockHoldings) => Promise<void>
  deleteStock: (stock: StockIdentity) => Promise<void>
  clearAll: () => Promise<void>
  selectStocksByTypes: (types: StockType[]) => Stock[]
}

let broadcastChannel: BroadcastChannel | null = null

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined') {
    return null
  }
  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel('self-select-stock')
    }
    catch {
      return null
    }
  }
  return broadcastChannel
}

export const useSelfSelectStockStore = create<SelfSelectStockState>((set, get) => ({
  stocks: [],
  loading: false,

  loadAll: async () => {
    set({ loading: true })
    try {
      const stocks = await selfSelectStockRepository.all()
      set({ stocks })
    }
    finally {
      set({ loading: false })
    }
  },

  saveStock: async (stock: Stock) => {
    await selfSelectStockRepository.save(stock)
    const stocks = await selfSelectStockRepository.all()
    set({ stocks })

    const channel = getBroadcastChannel()
    if (channel) {
      const event: BroadcastEvent = {
        event: 'save',
        payload: JSON.parse(JSON.stringify(stock)),
      }
      channel.postMessage(event)
    }
  },

  saveOrder: async (stocks: Stock[]) => {
    const rawData = JSON.parse(JSON.stringify(stocks))
    await selfSelectStockRepository.saveOrder(rawData)
    const updatedStocks = await selfSelectStockRepository.all()
    set({ stocks: updatedStocks })

    const channel = getBroadcastChannel()
    if (channel) {
      const event: BroadcastEvent = {
        event: 'saveOrder',
        payload: rawData,
      }
      channel.postMessage(event)
    }
  },

  updateHolding: async (stock, holdings) => {
    await selfSelectStockRepository.updateHolding(stock, holdings)
    set({ stocks: await selfSelectStockRepository.all() })
    getBroadcastChannel()?.postMessage({ event: 'save', payload: stock })
  },

  deleteStock: async (stock: StockIdentity) => {
    await selfSelectStockRepository.remove(stock)
    const stocks = await selfSelectStockRepository.all()
    set({ stocks })

    const channel = getBroadcastChannel()
    if (channel) {
      const event: BroadcastEvent = {
        event: 'delete',
        payload: stock,
      }
      channel.postMessage(event)
    }
  },

  clearAll: async () => {
    await selfSelectStockRepository.clear()
    set({ stocks: [] })
    getBroadcastChannel()?.postMessage({ event: 'clear' })
  },

  selectStocksByTypes: (types: StockType[]) => {
    return get().stocks.filter(stock => types.includes(stock.type))
  },
}))

if (typeof window !== 'undefined') {
  const channel = getBroadcastChannel()
  if (channel) {
    channel.onmessage = async () => {
      try {
        await useSelfSelectStockStore.getState().loadAll()
      } catch (error) {
        console.error('同步自选失败', error)
      }
    }
  }
}

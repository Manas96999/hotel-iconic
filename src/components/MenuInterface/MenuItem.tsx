"use client"

import { useCartStore } from "@/lib/store"
import { IMenu } from "@/types/menu"
import Image from "next/image"
import React, { useState } from "react"
import toast from "react-hot-toast"
import { getMenuCartKey, getMenuNameChoices } from "@/lib/menuNameChoices"

function MenuItem({ item }: { item: IMenu }) {
  const cartItems = useCartStore((state) => state.items)
  const addItem = useCartStore((state) => state.addItem)
  const incrementItem = useCartStore((state) => state.incrementItem)
  const decrementItem = useCartStore((state) => state.decrementItem)
  const choices = getMenuNameChoices(item.title)
  const [selectedName, setSelectedName] = useState("")
  const displayName = choices.length ? selectedName : item.title

  const checkoutItem = cartItems.find(_i => _i._id === item._id && _i.title === displayName)
  const qty = checkoutItem?.itemCount ?? 0

  const discount =
    item.originalPrice && item.originalPrice > item.price
      ? Math.round(
          ((item.originalPrice - item.price) / item.originalPrice) * 100
        )
      : null

  const handleUpdate = (newQty: number) => {
    if (choices.length && !selectedName) {
      toast.error("Choose the dish option first")
      return
    }
    const selectedItem = choices.length ? { ...item, title: selectedName } : item
    const cartKey = getMenuCartKey(selectedItem)
    if (qty === 0 && newQty === 1) {
      addItem(selectedItem)
    } else if (newQty > qty) {
      incrementItem(cartKey)
    } else {
      decrementItem(cartKey)
    }
  }

  return (
    <div className="w-full rounded-[24px] bg-white p-3 shadow-sm hover:shadow-xl transition-shadow duration-300 border border-[#e8e1d6] flex flex-col h-full group overflow-hidden">
      
      <div className="relative h-40 md:h-48 w-full rounded-xl overflow-hidden">
        <Image
          alt={item.title}
          fill
          crossOrigin="anonymous"
          src={item.image}
          className="object-cover transition-transform duration-700 group-hover:scale-105"
        />

        {discount && discount > 0 && (
          <span className="absolute top-2 left-2 rounded-md bg-black/70 backdrop-blur-md px-2.5 py-1 text-[10px] sm:text-xs font-semibold tracking-wider text-[#F8F5F0] uppercase">
            {discount}% OFF
          </span>
        )}
      </div>

      <div className="mt-3 flex flex-col flex-grow px-1 pb-1 space-y-1.5">
        <div className="flex items-start gap-1.5 justify-between">
          <h3 className="text-base sm:text-lg md:text-xl font-playfair font-bold text-[#1E1B16] leading-tight line-clamp-1 flex-1">
            {item.title}
          </h3>
          <span 
            className={`inline-flex items-center justify-center w-4 h-4 border ${item.isVeg === false ? 'border-red-600' : 'border-emerald-600'} p-[2px] rounded-xs shrink-0 mt-0.5`}
            title={item.isVeg === false ? 'Non-Vegetarian' : 'Pure Vegetarian'}
          >
            <span className={`w-2 h-2 rounded-full ${item.isVeg === false ? 'bg-red-600' : 'bg-emerald-600'}`} />
          </span>
        </div>

        {choices.length > 0 && (
          <label className="block">
            <span className="sr-only">Choose {item.title} option</span>
            <select
              value={selectedName}
              onChange={(event) => setSelectedName(event.target.value)}
              className="w-full rounded-lg border border-[#d8cbb7] bg-white px-2.5 py-2 text-xs font-semibold text-[#1E1B16] focus:outline-none focus:ring-2 focus:ring-[#A18D6D]"
            >
              <option value="">Choose one option</option>
              {choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
            </select>
          </label>
        )}

        {item.description ? (
          <p className="text-xs sm:text-sm text-[#6F624E] line-clamp-2 leading-relaxed font-light">
            {item.description}
          </p>
        ) : (
          <p className="text-xs text-[#6F624E] font-light italic opacity-70">
            Fresh & Delicious
          </p>
        )}

        <div className="mt-auto pt-3 flex items-center justify-between gap-1 w-full">
          <div className="flex flex-col shrink-0 min-w-0">
            {item.originalPrice && (
              <span className="text-[10px] line-through text-[#a39784] font-medium leading-none">
                ₹{item.originalPrice}
              </span>
            )}
            <span className="text-base sm:text-lg font-bold text-[#1E1B16] leading-tight">
              ₹{item.price}
            </span>
          </div>

          {qty === 0 ? (
            <button
              onClick={() => handleUpdate(1)}
              className="shrink-0 rounded-full border border-[#A18D6D] px-5 py-2 text-xs font-bold tracking-wider text-[#A18D6D] hover:bg-[#A18D6D] hover:text-white transition active:scale-95 shadow-2xs"
            >
              ADD
            </button>
          ) : (
            <div className="shrink-0 flex items-center gap-1 rounded-full border border-[#A18D6D] bg-[#F8F5F0] px-1 py-0.5 text-[#1E1B16] shadow-2xs">
              <button
                onClick={() => handleUpdate(qty-1)}
                className="text-lg font-bold w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/5 active:scale-90 text-[#1E1B16]"
                aria-label="Decrease quantity"
              >
                −
              </button>
              <span className="text-xs font-bold w-4 text-center font-mono">{qty}</span>
              <button
                onClick={() => handleUpdate(qty+1)}
                className="text-lg font-bold w-8 h-8 flex items-center justify-center rounded-full hover:bg-black/5 active:scale-90 text-[#1E1B16]"
                aria-label="Increase quantity"
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default MenuItem

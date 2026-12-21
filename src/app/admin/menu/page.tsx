"use client";

import React, { useState, useEffect } from "react";
import toast from "react-hot-toast";
import { BRAND } from "@/lib/brand";
import { inferIsVeg } from "@/lib/inferVeg";
import { Plus, Trash2, Edit2, Image as ImageIcon, Save, X, Search, CheckCircle2, XCircle, Tag, Utensils, Download } from "lucide-react";
import { v4 as uuidv4 } from "uuid";
import { generateShortCode } from "@/lib/menuSource";

type MenuItem = {
  id: string;
  name: string;
  description: string;
  price: number;
  original_price: number | null;
  image_url: string;
  section: string;
  is_available: boolean;
  is_veg?: boolean;
  short_code?: string;
  short_code_2?: string;
  choice?: "Veg" | "Non-Veg" | "Egg";
  dine_in?: boolean;
  pickup?: boolean;
  delivery?: boolean;
  base_price?: number;
  ac_price?: number;
  garden_price?: number;
  rooftop_price?: number;
  terrace_price?: number;
  home_delivery_price?: number;
  ac_enabled?: boolean;
  garden_enabled?: boolean;
  rooftop_enabled?: boolean;
  terrace_enabled?: boolean;
  home_delivery_enabled?: boolean;
  hsn_code?: string;
  ignore_tax?: boolean;
  ignore_discount?: boolean;
};

export default function MenuBuilder() {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  
  // Form State
  const [formData, setFormData] = useState<Partial<MenuItem>>({});
  const [customCategory, setCustomCategory] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    fetchMenu();
  }, []);

  const fetchMenu = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/menu", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || "load failed");
      const normalized = (json.items || []) as any[];
      normalized.sort((x: any, y: any) => (x.section || '').localeCompare(y.section || ''));
      setItems(normalized);
    } catch (e) {
      console.error("Menu fetch error:", e);
      toast.error("Failed to load menu");
    }
    setLoading(false);
  };

  // Extract unique categories
  const categories = Array.from(new Set(items.map((i) => i.section || "General"))).filter(Boolean);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const file = e.target.files[0];
    
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/upload-image', { method: 'POST', body: fd });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'Upload failed');
      setFormData({ ...formData, image_url: json.publicUrl });
    } catch (err: any) {
      toast.error(err?.message || "Image upload failed");
      setUploading(false);
      return;
    }
    setUploading(false);
    toast.success("Image uploaded!");
  };

  const handleSave = async () => {
    const finalSection = formData.section === "__NEW__" ? customCategory.trim() : formData.section;

    if (!formData.name || !formData.price || !finalSection) {
      toast.error("Name, Price, and Category are required!");
      return;
    }

    const payload = {
      ...formData,
      short_code: String(formData.short_code || generateShortCode(String(formData.name || ""))).trim().toLowerCase(),
      short_code_2: String(formData.short_code_2 || "").trim().toLowerCase(),
      base_price: formData.base_price ?? formData.price,
      section: finalSection,
      is_available: formData.is_available ?? true,
      choice: formData.choice || "Veg",
      is_veg: formData.choice === "Veg"
        ? true
        : formData.choice === "Non-Veg"
          ? false
          : formData.choice === "Egg"
            ? false
            : formData.is_veg ?? inferIsVeg(String(formData.name || ''), String(finalSection || '')),
    };

    try {
      if (editingId === "new") {
        const res = await fetch("/api/admin/menu", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "insert", data: payload })
        });
        const responseData = await res.json().catch(() => ({}));
        if (!res.ok) {
          const details = responseData.error || responseData.details;
          throw new Error(
            typeof details === "string"
              ? details
              : details
                ? JSON.stringify(details)
                : `Menu save failed (${res.status})`
          );
        }
        toast.success("New dish added successfully!");
      } else {
        const res = await fetch("/api/admin/menu", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "update", id: editingId, data: payload })
        });
        const responseData = await res.json().catch(() => ({}));
        if (!res.ok) {
          const details = responseData.error || responseData.details;
          throw new Error(
            typeof details === "string"
              ? details
              : details
                ? JSON.stringify(details)
                : `Menu save failed (${res.status})`
          );
        }
        toast.success("Dish updated!");
      }
      
      setEditingId(null);
      setFormData({});
      setCustomCategory("");
      fetchMenu();
    } catch (e: any) {
      const message = e?.message || "Failed to save dish";
      console.error("Failed to save dish:", e);
      toast.error(message);
    }
  };

  const toggleAvailability = async (item: MenuItem) => {
    const newStatus = !item.is_available;
    // Optimistic update
    setItems(prev => prev.map(i => i.id === item.id ? { ...i, is_available: newStatus } : i));

    try {
      const res = await fetch("/api/admin/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", id: item.id, data: { is_available: newStatus } })
      });
      if (!res.ok) throw new Error();
      toast.success(`${item.name} marked as ${newStatus ? 'Available' : 'Sold Out'}`);
    } catch (e) {
      toast.error("Failed to update status");
      fetchMenu(); // Revert
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Are you sure you want to delete "${name}"?`)) return;
    const res = await fetch("/api/admin/menu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", id })
    });
    if (!res.ok) toast.error("Failed to delete item");
    else {
      toast.success("Item deleted!");
      fetchMenu();
    }
  };

  const openAddModal = (defaultCategory?: string) => {
    const selectedCat = defaultCategory || (activeCategory !== "ALL" ? activeCategory : categories[0] || "Starters");
    setFormData({
      is_available: true,
      section: selectedCat,
      price: undefined,
      name: "",
      description: "",
      original_price: null,
      image_url: "",
      choice: "Veg",
      dine_in: true,
      pickup: true,
      delivery: true,
      base_price: undefined,
      ac_enabled: false,
      garden_enabled: false,
      rooftop_enabled: false,
      terrace_enabled: false,
      home_delivery_enabled: false,
      ignore_tax: false,
      ignore_discount: false,
    });
    setCustomCategory("");
    setEditingId("new");
  };

  // Filtering
  const filteredItems = items.filter(i => {
    const matchesCategory = activeCategory === "ALL" || i.section === activeCategory;
    const query = searchQuery.trim().toLowerCase();
    const matchesSearch = !query ||
                          i.name.toLowerCase().includes(query) ||
                          (i.section && i.section.toLowerCase().includes(query)) ||
                          String(i.short_code || "").toLowerCase().includes(query) ||
                          String(i.short_code_2 || "").toLowerCase().includes(query);
    return matchesCategory && matchesSearch;
  });

  // Group items by category for structured layout
  const groupedCategories = (activeCategory === "ALL" ? categories : [activeCategory]).filter(Boolean);

  const handleDownloadMenuPdf = async () => {
    if (!items.length) {
      toast.error("No menu items available to export.");
      return;
    }
    try {
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const dateStr = new Date().toLocaleDateString("en-IN");

      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text(`${BRAND.name} — Full Menu`, 14, 16);

      doc.setFontSize(9.5);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(100);
      doc.text(`Generated on ${dateStr} • Total Dishes: ${items.length}`, 14, 22);
      doc.setTextColor(0);

      const grouped = new Map<string, MenuItem[]>();
      for (const item of items) {
        const cat = (item.section || "Other").trim();
        if (!grouped.has(cat)) grouped.set(cat, []);
        grouped.get(cat)!.push(item);
      }

      let currentY = 28;
      for (const [category, catItems] of grouped.entries()) {
        if (currentY > 260) {
          doc.addPage();
          currentY = 16;
        }
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text(`${category} (${catItems.length})`, 14, currentY);

        autoTable(doc, {
          startY: currentY + 2,
          head: [["Code", "Dish Name", "Type", "Price (Rs.)", "Status"]],
          body: catItems.map((it) => {
            const code = (it.short_code || it.short_code_2 || "-").toUpperCase();
            const isVeg = typeof it.is_veg === "boolean" ? it.is_veg : inferIsVeg(it.name, it.section);
            const typeLabel = it.choice || (isVeg ? "Veg" : "Non-Veg");
            const priceLabel = `Rs. ${Number(it.price || 0)}`;
            const statusLabel = it.is_available ? "Available" : "Out of Stock";
            return [code, it.name, typeLabel, priceLabel, statusLabel];
          }),
          theme: "grid",
          styles: { fontSize: 8.5, cellPadding: 2 },
          headStyles: { fillColor: [30, 27, 22], textColor: 255, fontStyle: "bold" },
          columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 85 },
            2: { cellWidth: 24 },
            3: { cellWidth: 26, halign: "right" },
            4: { cellWidth: 27 },
          },
          margin: { left: 14, right: 14 },
        });

        const lastY = (doc as any).lastAutoTable?.finalY;
        currentY = (typeof lastY === "number" ? lastY : currentY + 20) + 8;
      }

      const safeBrand = BRAND.name.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
      doc.save(`${safeBrand || "Hotel"}_Menu_${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success("Menu PDF downloaded!");
    } catch (err) {
      console.error("Failed to generate menu PDF:", err);
      toast.error("Could not generate Menu PDF.");
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 p-3 sm:p-6 lg:p-10 font-sans w-full max-w-full overflow-x-hidden">
      <div className="max-w-6xl mx-auto">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="text-2xl sm:text-3xl font-black text-gray-900 flex items-center gap-2.5">
              <span className="p-1.5 sm:p-2 bg-amber-100 text-amber-800 rounded-xl text-lg sm:text-xl">📖</span> Menu & Categories
            </h1>
            <p className="text-gray-500 text-xs sm:text-sm mt-0.5">Manage dishes, prices, and In-Stock / Sold-Out status.</p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleDownloadMenuPdf}
              disabled={loading || items.length === 0}
              className="w-full sm:w-auto bg-emerald-600 text-white px-4 py-2.5 sm:py-3 rounded-xl font-bold hover:bg-emerald-700 transition active:scale-95 flex items-center justify-center gap-2 shadow-sm text-sm disabled:opacity-50"
            >
              <Download size={17}/> Download Menu PDF
            </button>
            <button 
              onClick={() => openAddModal()}
              className="w-full sm:w-auto bg-blue-600 text-white px-5 py-2.5 sm:py-3 rounded-xl font-bold hover:bg-blue-700 transition active:scale-95 flex items-center justify-center gap-2 shadow-sm text-sm"
            >
              <Plus size={18}/> Add New Dish
            </button>
          </div>
        </div>

        {/* Search & Category Filter Tabs */}
        <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 mb-8 space-y-4">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            {/* Search */}
            <div className="relative w-full md:w-80">
              <input
                type="text"
                placeholder="Search dish, category or short code..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl py-2.5 pl-4 pr-10 text-sm font-medium focus:outline-none focus:border-blue-500 focus:bg-white transition"
              />
            </div>

            <div className="text-sm text-gray-500 font-medium">
              Total <span className="font-bold text-gray-900">{items.length}</span> dishes across <span className="font-bold text-gray-900">{categories.length}</span> categories
            </div>
          </div>

          {/* Category Tabs */}
          <div className="flex items-center gap-2 overflow-x-auto pt-2 pb-1 border-t border-gray-100">
            <button
              onClick={() => setActiveCategory("ALL")}
              className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition whitespace-nowrap ${
                activeCategory === "ALL"
                  ? "bg-gray-900 text-white shadow-sm"
                  : "bg-gray-100 text-gray-600 hover:bg-gray-200"
              }`}
            >
              All Items ({items.length})
            </button>
            {categories.map(cat => {
              const count = items.filter(i => i.section === cat).length;
              const handleDownloadMenuPdf = async () => {
    if (!items.length) {
      toast.error("No menu items available to export.");
      return;
    }
    try {
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const dateStr = new Date().toLocaleDateString("en-IN");

      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text(`${BRAND.name} — Full Menu`, 14, 16);

      doc.setFontSize(9.5);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(100);
      doc.text(`Generated on ${dateStr} • Total Dishes: ${items.length}`, 14, 22);
      doc.setTextColor(0);

      const grouped = new Map<string, MenuItem[]>();
      for (const item of items) {
        const cat = (item.section || "Other").trim();
        if (!grouped.has(cat)) grouped.set(cat, []);
        grouped.get(cat)!.push(item);
      }

      let currentY = 28;
      for (const [category, catItems] of grouped.entries()) {
        if (currentY > 260) {
          doc.addPage();
          currentY = 16;
        }
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text(`${category} (${catItems.length})`, 14, currentY);

        autoTable(doc, {
          startY: currentY + 2,
          head: [["Code", "Dish Name", "Type", "Price (Rs.)", "Status"]],
          body: catItems.map((it) => {
            const code = (it.short_code || it.short_code_2 || "-").toUpperCase();
            const isVeg = typeof it.is_veg === "boolean" ? it.is_veg : inferIsVeg(it.name, it.section);
            const typeLabel = it.choice || (isVeg ? "Veg" : "Non-Veg");
            const priceLabel = `Rs. ${Number(it.price || 0)}`;
            const statusLabel = it.is_available ? "Available" : "Out of Stock";
            return [code, it.name, typeLabel, priceLabel, statusLabel];
          }),
          theme: "grid",
          styles: { fontSize: 8.5, cellPadding: 2 },
          headStyles: { fillColor: [30, 27, 22], textColor: 255, fontStyle: "bold" },
          columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 85 },
            2: { cellWidth: 24 },
            3: { cellWidth: 26, halign: "right" },
            4: { cellWidth: 27 },
          },
          margin: { left: 14, right: 14 },
        });

        const lastY = (doc as any).lastAutoTable?.finalY;
        currentY = (typeof lastY === "number" ? lastY : currentY + 20) + 8;
      }

      const safeBrand = BRAND.name.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
      doc.save(`${safeBrand || "Hotel"}_Menu_${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success("Menu PDF downloaded!");
    } catch (err) {
      console.error("Failed to generate menu PDF:", err);
      toast.error("Could not generate Menu PDF.");
    }
  };

  return (
                <button
                  key={cat}
                  onClick={() => setActiveCategory(cat)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition whitespace-nowrap flex items-center gap-1.5 ${
                    activeCategory === cat
                      ? "bg-amber-600 text-white shadow-sm"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  }`}
                >
                  <span>{cat}</span>
                  <span className="opacity-75 text-[10px]">({count})</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Add/Edit Modal */}
        {editingId && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl animate-in zoom-in-95 duration-200 max-h-[90vh] flex flex-col">
              <div className="bg-gray-900 text-white p-5 flex justify-between items-center">
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Utensils size={20} className="text-amber-400"/>
                  {editingId === "new" ? "Add New Dish to Menu" : `Edit "${formData.name}"`}
                </h2>
                <button onClick={() => setEditingId(null)} className="text-gray-400 hover:text-white">
                  <X size={20}/>
                </button>
              </div>

              <div className="p-6 overflow-y-auto space-y-4 flex-1">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Category Selector */}
                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Category / Section</label>
                    <select
                      value={formData.section || ""}
                      onChange={e => setFormData({ ...formData, section: e.target.value })}
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold text-gray-800 focus:border-amber-500 outline-none"
                    >
                      {categories.map(cat => (
                        <option key={cat} value={cat}>{cat}</option>
                      ))}
                      <option value="__NEW__">➕ Create New Category...</option>
                    </select>

                    {formData.section === "__NEW__" && (
                      <input
                        type="text"
                        placeholder="Type new category name (e.g. Sizzlers, Mocktails)..."
                        value={customCategory}
                        onChange={e => setCustomCategory(e.target.value)}
                        className="mt-2 w-full border-2 border-amber-300 bg-amber-50 rounded-xl p-2.5 text-sm font-bold text-gray-800 outline-none"
                        autoFocus
                      />
                    )}
                  </div>

                  {/* Name */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Dish Name</label>
                    <input
                      type="text"
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold text-gray-800 focus:border-amber-500 outline-none"
                      value={formData.name || ''}
                      onChange={e => setFormData({...formData, name: e.target.value})}
                      placeholder="e.g. Butter Chicken"
                    />
                  </div>

                  {/* Short Codes */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Short Code</label>
                    <input
                      type="text"
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold text-gray-800 focus:border-amber-500 outline-none"
                      value={formData.short_code || ""}
                      onChange={e => setFormData({ ...formData, short_code: e.target.value })}
                      placeholder={generateShortCode(String(formData.name || ""))}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Short Code 2 (Optional)</label>
                    <input
                      type="text"
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold text-gray-800 focus:border-amber-500 outline-none"
                      value={formData.short_code_2 || ""}
                      onChange={e => setFormData({ ...formData, short_code_2: e.target.value })}
                      placeholder="Optional alternate code"
                    />
                  </div>

                  {/* Choice */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Choice</label>
                    <select
                      value={formData.choice || "Veg"}
                      onChange={e => setFormData({ ...formData, choice: e.target.value as "Veg" | "Non-Veg" | "Egg" })}
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold text-gray-800 focus:border-amber-500 outline-none bg-white"
                    >
                      <option value="Veg">🟢 Veg</option>
                      <option value="Non-Veg">🔴 Non-Veg</option>
                      <option value="Egg">🥚 Egg</option>
                    </select>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Order Types</label>
                    <div className="flex flex-wrap gap-2">
                      {([
                        ["dine_in", "Dine In"],
                        ["pickup", "Pick Up"],
                        ["delivery", "Delivery"],
                      ] as const).map(([field, label]) => (
                        <label key={field} className="flex items-center gap-2 border rounded-xl px-3 py-2 text-sm font-bold text-gray-700">
                          <input
                            type="checkbox"
                            checked={formData[field] !== false}
                            onChange={e => setFormData({ ...formData, [field]: e.target.checked })}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Original Price */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                      Original Price (₹) <span className="text-gray-400 font-normal lowercase">(optional for discount badge)</span>
                    </label>
                    <input
                      type="number"
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-medium text-gray-800 focus:border-amber-500 outline-none"
                      value={formData.original_price ?? ''}
                      onChange={e => setFormData({...formData, original_price: e.target.value ? parseFloat(e.target.value) : null})}
                      placeholder="e.g. 350"
                    />
                  </div>

                  {/* Pricing & Tax */}
                  <div className="md:col-span-2 border-t pt-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-black text-gray-900">Pricing & Tax</h3>
                      <button
                        type="button"
                        onClick={() => {
                          const base = Number(formData.base_price ?? formData.price ?? 0);
                          setFormData({
                            ...formData,
                            ac_price: base,
                            garden_price: base,
                            rooftop_price: base,
                            terrace_price: base,
                            home_delivery_price: base,
                          });
                        }}
                        className="text-xs font-bold text-blue-700 bg-blue-50 px-3 py-1.5 rounded-lg"
                      >
                        Apply base price to all
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Base Item Price (₹)</label>
                        <input
                          type="number"
                          className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold"
                          value={formData.base_price ?? formData.price ?? ""}
                          onChange={e => {
                            const value = e.target.value ? parseFloat(e.target.value) : undefined;
                            setFormData({ ...formData, base_price: value, price: value });
                          }}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">HSN Code</label>
                        <input
                          type="text"
                          className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold"
                          value={formData.hsn_code || ""}
                          onChange={e => setFormData({ ...formData, hsn_code: e.target.value })}
                        />
                      </div>
                    </div>
                    {([
                      ["ac", "AC", "ac_price", "ac_enabled"],
                      ["garden", "Garden", "garden_price", "garden_enabled"],
                      ["rooftop", "RoofTop", "rooftop_price", "rooftop_enabled"],
                      ["terrace", "Terrace", "terrace_price", "terrace_enabled"],
                      ["home_delivery", "Home Delivery", "home_delivery_price", "home_delivery_enabled"],
                    ] as const).map(([key, label, priceField, enabledField]) => (
                      <div key={key} className="grid grid-cols-[1fr_120px] gap-2 items-center">
                        <label className="flex items-center gap-2 text-sm font-bold text-gray-700">
                          <input
                            type="checkbox"
                            checked={formData[enabledField] === true}
                            onChange={e => setFormData({ ...formData, [enabledField]: e.target.checked })}
                          />
                          {label}
                        </label>
                        <input
                          type="number"
                          disabled={!formData[enabledField]}
                          className="border-2 border-gray-200 rounded-xl p-2 text-sm font-bold disabled:bg-gray-100"
                          value={formData[priceField] ?? ""}
                          onChange={e => setFormData({
                            ...formData,
                            [priceField]: e.target.value ? parseFloat(e.target.value) : undefined,
                          })}
                          placeholder="₹"
                        />
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-4">
                      <label className="flex items-center gap-2 text-sm font-bold text-gray-700">
                        <input
                          type="checkbox"
                          checked={formData.ignore_tax === true}
                          onChange={e => setFormData({ ...formData, ignore_tax: e.target.checked })}
                        />
                        Ignore Tax
                      </label>
                      <label className="flex items-center gap-2 text-sm font-bold text-gray-700">
                        <input
                          type="checkbox"
                          checked={formData.ignore_discount === true}
                          onChange={e => setFormData({ ...formData, ignore_discount: e.target.checked })}
                        />
                        Ignore Discount
                      </label>
                    </div>
                  </div>

                  {/* Availability */}
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Stock Availability</label>
                    <select
                      value={formData.is_available ? "true" : "false"}
                      onChange={e => setFormData({ ...formData, is_available: e.target.value === "true" })}
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm font-bold text-gray-800 outline-none"
                    >
                      <option value="true">🟢 In Stock (Available)</option>
                      <option value="false">🔴 Out of Stock (Sold Out)</option>
                    </select>
                  </div>

                  {/* Description */}
                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Description (Optional)</label>
                    <textarea
                      rows={2}
                      className="w-full border-2 border-gray-200 rounded-xl p-2.5 text-sm text-gray-800 focus:border-amber-500 outline-none"
                      value={formData.description || ''}
                      onChange={e => setFormData({...formData, description: e.target.value})}
                      placeholder="e.g. Cooked in rich creamy tomato cashew gravy with authentic spices."
                    />
                  </div>

                  {/* Image */}
                  <div className="md:col-span-2">
                    <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">Dish Image</label>
                    <div className="flex items-center gap-4">
                      {formData.image_url ? (
                        <img src={formData.image_url} alt="Preview" className="w-16 h-16 object-cover rounded-xl border-2 border-gray-200 shadow-sm" />
                      ) : (
                        <div className="w-16 h-16 bg-gray-100 border-2 border-dashed rounded-xl flex items-center justify-center text-gray-400">
                          <ImageIcon size={24}/>
                        </div>
                      )}
                      <div>
                        <label className="cursor-pointer inline-flex items-center gap-2 bg-gray-100 hover:bg-gray-200 px-4 py-2 rounded-xl font-bold text-xs text-gray-700 transition">
                          {uploading ? "Uploading..." : "Upload Photo"}
                          <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} disabled={uploading} />
                        </label>
                        <p className="text-[11px] text-gray-400 mt-1">Square or horizontal photos look best.</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-4 bg-gray-50 border-t flex justify-end gap-3">
                <button
                  onClick={() => setEditingId(null)}
                  className="px-5 py-2.5 text-gray-600 font-bold hover:bg-gray-200 rounded-xl text-sm transition"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  className="bg-green-600 text-white px-6 py-2.5 rounded-xl font-bold hover:bg-green-700 transition active:scale-95 flex items-center gap-2 text-sm shadow-sm"
                >
                  <Save size={18}/> Save Dish
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Menu Listings by Category */}
        {loading ? (
          <div className="text-center py-24 font-bold text-gray-400">Loading Menu Catalog...</div>
        ) : filteredItems.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 text-center text-gray-400 font-medium border border-gray-100 shadow-sm">
            No dishes found matching your search.
          </div>
        ) : (
          <div className="space-y-8">
            {groupedCategories.map(cat => {
              const catItems = filteredItems.filter(i => (i.section || "General") === cat);
              if (catItems.length === 0) return null;

              const handleDownloadMenuPdf = async () => {
    if (!items.length) {
      toast.error("No menu items available to export.");
      return;
    }
    try {
      const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);

      const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const dateStr = new Date().toLocaleDateString("en-IN");

      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text(`${BRAND.name} — Full Menu`, 14, 16);

      doc.setFontSize(9.5);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(100);
      doc.text(`Generated on ${dateStr} • Total Dishes: ${items.length}`, 14, 22);
      doc.setTextColor(0);

      const grouped = new Map<string, MenuItem[]>();
      for (const item of items) {
        const cat = (item.section || "Other").trim();
        if (!grouped.has(cat)) grouped.set(cat, []);
        grouped.get(cat)!.push(item);
      }

      let currentY = 28;
      for (const [category, catItems] of grouped.entries()) {
        if (currentY > 260) {
          doc.addPage();
          currentY = 16;
        }
        doc.setFontSize(11);
        doc.setFont("helvetica", "bold");
        doc.text(`${category} (${catItems.length})`, 14, currentY);

        autoTable(doc, {
          startY: currentY + 2,
          head: [["Code", "Dish Name", "Type", "Price (Rs.)", "Status"]],
          body: catItems.map((it) => {
            const code = (it.short_code || it.short_code_2 || "-").toUpperCase();
            const isVeg = typeof it.is_veg === "boolean" ? it.is_veg : inferIsVeg(it.name, it.section);
            const typeLabel = it.choice || (isVeg ? "Veg" : "Non-Veg");
            const priceLabel = `Rs. ${Number(it.price || 0)}`;
            const statusLabel = it.is_available ? "Available" : "Out of Stock";
            return [code, it.name, typeLabel, priceLabel, statusLabel];
          }),
          theme: "grid",
          styles: { fontSize: 8.5, cellPadding: 2 },
          headStyles: { fillColor: [30, 27, 22], textColor: 255, fontStyle: "bold" },
          columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 85 },
            2: { cellWidth: 24 },
            3: { cellWidth: 26, halign: "right" },
            4: { cellWidth: 27 },
          },
          margin: { left: 14, right: 14 },
        });

        const lastY = (doc as any).lastAutoTable?.finalY;
        currentY = (typeof lastY === "number" ? lastY : currentY + 20) + 8;
      }

      const safeBrand = BRAND.name.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
      doc.save(`${safeBrand || "Hotel"}_Menu_${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success("Menu PDF downloaded!");
    } catch (err) {
      console.error("Failed to generate menu PDF:", err);
      toast.error("Could not generate Menu PDF.");
    }
  };

  return (
                <div key={cat} className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
                  
                  {/* Category Header */}
                  <div className="bg-gradient-to-r from-gray-900 to-gray-800 text-white px-4 py-3 sm:px-6 sm:py-4 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                      <span className="text-amber-400 font-black text-sm sm:text-lg">●</span>
                      <h2 className="text-sm sm:text-lg font-bold tracking-wide truncate">{cat}</h2>
                      <span className="bg-white/10 text-white/80 text-[10px] sm:text-xs px-2 py-0.5 rounded-full font-bold shrink-0">
                        {catItems.length} items
                      </span>
                    </div>

                    <button
                      onClick={() => openAddModal(cat)}
                      className="bg-amber-500 hover:bg-amber-600 text-gray-950 font-bold px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-lg text-[11px] sm:text-xs flex items-center gap-1 transition active:scale-95 shadow-sm shrink-0 whitespace-nowrap"
                    >
                      <Plus size={14}/> Add to {cat}
                    </button>
                  </div>

                  {/* Desktop Table View */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider border-b border-gray-100">
                        <tr>
                          <th className="p-4 font-bold">Dish</th>
                          <th className="p-4 font-bold">Price</th>
                          <th className="p-4 font-bold text-center">Status</th>
                          <th className="p-4 font-bold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-sm">
                        {catItems.map(item => (
                          <tr key={item.id} className="hover:bg-gray-50/80 transition">
                            <td className="p-4">
                              <div className="flex items-center gap-3">
                                <img
                                  src={item.image_url || '/menu/placeholder.jpg'}
                                  alt={item.name}
                                  className="w-12 h-12 rounded-xl object-cover border border-gray-100 shadow-sm shrink-0"
                                  onError={(e) => { (e.target as any).src = '/hotel-white-bliss.jpg'; }}
                                />
                                <div>
                                  <p className="font-bold text-gray-900">{item.name}</p>
                                  {item.description && (
                                    <p className="text-xs text-gray-400 line-clamp-1 max-w-sm mt-0.5">{item.description}</p>
                                  )}
                                </div>
                              </div>
                            </td>

                            <td className="p-4">
                              <div className="font-bold text-gray-900">₹{item.price}</div>
                              {item.original_price && (
                                <div className="text-xs text-gray-400 line-through">₹{item.original_price}</div>
                              )}
                            </td>

                            {/* Live Availability Toggle */}
                            <td className="p-4 text-center">
                              <button
                                onClick={() => toggleAvailability(item)}
                                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition active:scale-95 ${
                                  item.is_available
                                    ? "bg-green-100 text-green-700 hover:bg-green-200"
                                    : "bg-red-100 text-red-700 hover:bg-red-200"
                                }`}
                              >
                                {item.is_available ? (
                                  <>
                                    <CheckCircle2 size={14}/> In Stock
                                  </>
                                ) : (
                                  <>
                                    <XCircle size={14}/> Out of Stock
                                  </>
                                )}
                              </button>
                            </td>

                            <td className="p-4 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => { setFormData(item); setEditingId(item.id); }}
                                  className="p-2 text-blue-600 hover:bg-blue-50 rounded-xl transition"
                                  title="Edit Dish"
                                >
                                  <Edit2 size={16}/>
                                </button>
                                <button
                                  onClick={() => handleDelete(item.id, item.name)}
                                  className="p-2 text-red-500 hover:bg-red-50 rounded-xl transition"
                                  title="Delete Dish"
                                >
                                  <Trash2 size={16}/>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards View (100% responsive on small phone screens) */}
                  <div className="block md:hidden divide-y divide-gray-100">
                    {catItems.map(item => (
                      <div key={item.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-gray-50/50 transition">
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={item.image_url || '/menu/placeholder.jpg'}
                            alt={item.name}
                            className="w-14 h-14 rounded-xl object-cover border border-gray-100 shadow-sm shrink-0"
                            onError={(e) => { (e.target as any).src = '/hotel-white-bliss.jpg'; }}
                          />
                          <div className="min-w-0">
                            <h3 className="font-bold text-gray-900 text-sm truncate">{item.name}</h3>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="font-extrabold text-gray-900 text-sm">₹{item.price}</span>
                              {item.original_price && (
                                <span className="text-[11px] text-gray-400 line-through">₹{item.original_price}</span>
                              )}
                            </div>
                            <button
                              onClick={() => toggleAvailability(item)}
                              className={`mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold transition active:scale-95 ${
                                item.is_available
                                  ? "bg-green-100 text-green-700"
                                  : "bg-red-100 text-red-700"
                              }`}
                            >
                              {item.is_available ? "● In Stock" : "● Sold Out"}
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => { setFormData(item); setEditingId(item.id); }}
                            className="p-2 text-blue-600 hover:bg-blue-50 rounded-xl transition"
                            title="Edit"
                          >
                            <Edit2 size={16}/>
                          </button>
                          <button
                            onClick={() => handleDelete(item.id, item.name)}
                            className="p-2 text-red-500 hover:bg-red-50 rounded-xl transition"
                            title="Delete"
                          >
                            <Trash2 size={16}/>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                </div>
              );
            })}
          </div>
        )}

      </div>
    </div>
  );
}

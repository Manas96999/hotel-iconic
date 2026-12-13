export interface IMenu {
  _id: string;
  merchantId: string;
  image: string;
  title: string;
  description?: string;
  price: number;
  quantity: number;
  originalPrice?: number;
  section: string;
  isVeg?: boolean;
  short_code?: string;
  short_code_2?: string;
  createdAt: Date;
  updatedAt: Date;
}

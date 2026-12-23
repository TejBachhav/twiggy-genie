const CUISINE_IMAGES: Record<string, string> = {
  "south indian": "/images/cuisine-south-indian.jpg",
  "north indian": "/images/cuisine-north-indian.jpg",
  biryani: "/images/cuisine-biryani.jpg",
  chinese: "/images/cuisine-chinese.jpg",
  "street food": "/images/cuisine-street-food.jpg",
  seafood: "/images/cuisine-seafood.jpg",
  healthy: "/images/cuisine-healthy.jpg",
  desserts: "/images/cuisine-desserts.jpg",
};

export function getRestaurantImage(cuisine?: string | null): string {
  const key = (cuisine || "").trim().toLowerCase();
  return CUISINE_IMAGES[key] || "/images/cuisine-north-indian.jpg";
}

export function getDishImage(dishName?: string | null, fallbackCuisine?: string | null): string {
  const name = (dishName || "").toLowerCase();
  if (!name) return getRestaurantImage(fallbackCuisine);

  // Desserts
  if (name.includes("brownie")) return "/images/dish-brownie.jpg";
  if (name.includes("gulab jamun")) return "/images/dish-gulab-jamun.jpg";
  if (name.includes("rasmalai") || name.includes("custard") || name.includes("chikki")) {
    return "/images/dish-rasmalai.jpg";
  }

  // South Indian
  if (name.includes("medu vada") || name.includes("vada") && !name.includes("vada pav")) {
    return "/images/dish-medu-vada.jpg";
  }
  if (name.includes("idli")) return "/images/dish-idli-sambar.jpg";
  if (name.includes("upma") || name.includes("khichdi") || name.includes("lemon rice")) {
    return "/images/dish-upma-khichdi.jpg";
  }
  if (name.includes("dosa")) return "/images/dish-dosa.jpg";

  // Biryani
  if (name.includes("biryani")) {
    return name.includes("chicken") || name.includes("mutton") || name.includes("egg")
      ? "/images/dish-chicken-biryani.jpg"
      : "/images/cuisine-biryani.jpg";
  }

  // North Indian & Meat Curries
  if (name.includes("butter chicken") || name.includes("chettinad chicken") || name.includes("rogan josh")) {
    return "/images/dish-butter-chicken.jpg";
  }
  if (name.includes("chilli paneer")) return "/images/dish-chilli-paneer.jpg";
  if (name.includes("kadai paneer") || name.includes("chole") || name.includes("dal makhani")) {
    return "/images/dish-kadai-paneer.jpg";
  }
  if (name.includes("paneer") && !name.includes("salad")) return "/images/dish-paneer.jpg";
  if (name.includes("jeera rice")) return "/images/dish-jeera-rice.jpg";
  if (name.includes("paratha") || name.includes("naan") || name.includes("roti")) {
    return "/images/dish-naan-paratha.jpg";
  }

  // Indo-Chinese
  if (name.includes("manchurian") || name.includes("kung pao")) return "/images/dish-manchurian.jpg";
  if (name.includes("fried rice") || name.includes("hakka") || name.includes("noodles") || name.includes("schezwan")) {
    return "/images/dish-fried-rice.jpg";
  }

  // Seafood
  if (name.includes("prawn") || name.includes("crab")) return "/images/dish-prawn-curry.jpg";
  if (name.includes("fish") || name.includes("coastal")) return "/images/dish-fish-fry.jpg";

  // Street Food
  if (name.includes("pav bhaji")) return "/images/dish-pav-bhaji.jpg";
  if (name.includes("vada pav") || name.includes("dabeli") || name.includes("kathi")) {
    return "/images/dish-vada-pav.jpg";
  }
  if (name.includes("pani puri") || name.includes("bhel") || name.includes("sprouts")) {
    return "/images/dish-pani-puri.jpg";
  }

  // Healthy
  if (name.includes("quinoa") || name.includes("salad") || name.includes("grilled chicken bowl")) {
    return "/images/dish-quinoa-salad.jpg";
  }

  return getRestaurantImage(fallbackCuisine);
}

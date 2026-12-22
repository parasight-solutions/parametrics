const variants = {
  red: "text-red-600",
  white: "text-white",
};

export default function FieldError({ id, variant = "red", className, error }) {
  return (
    error && (
      <p id={id} role={id ? "alert" : undefined} className={`${className} text-xs ${variants[variant]}`}>{error}</p>
    )
  );
}

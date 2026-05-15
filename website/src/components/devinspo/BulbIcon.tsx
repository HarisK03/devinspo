type BulbIconProps = {
  className?: string;
};

export function BulbIcon({ className }: BulbIconProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      role="img"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M32 6c-11.05 0-20 8.95-20 20 0 7.5 4.15 14.03 10.2 17.4L22 50h20l-.2-6.6C47.85 40.03 52 33.5 52 26 52 14.95 43.05 6 32 6z" />
      <path d="M24 54h16" />
      <path d="M26 58h12" />
    </svg>
  );
}

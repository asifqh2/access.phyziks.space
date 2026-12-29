import BookingClient from './BookingClient';

export const metadata = {
  title: 'Book a session | Phyziks.space',
  description: 'Choose an available appointment slot and send your question.',
};

export default function BookingPage() {
  return <BookingClient />;
}

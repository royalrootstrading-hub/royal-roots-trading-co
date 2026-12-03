create policy "Sales admins can delete customer enquiries" on public.customer_enquiries
  for delete to authenticated using ((select private.is_product_admin()));

const routes = [
  { endpoint: "/userinfo_copy", method: "POST", action: "db.userinfo_copy" }, 
  { endpoint: "/userinfo_view/:label", method: "GET", action: "db.userinfo_view" }, 
  { endpoint: "/userinfo_view_settings", method: "GET", action: "db.userinfo_view" },
  { endpoint: "/userinfo_upload", method: "POST", action: "db.userinfo_upload" },
  { endpoint: "/userinfo_update", method: "POST", action: "db.userinfo_update" },
  { endpoint: "/userinfo_update_single", method: "POST", action: "db.userinfo_update_single" },
  { endpoint: "/userinfo_remove", method: "POST", action: "db.userinfo_remove" },  
  //
  { endpoint: "/post_create", method: "POST", action: "gpt.post_create" },  
  { endpoint: "/post_update", method: "POST", action: "db.post_update" }, 
  { endpoint: "/post_view/:id", method: "GET", action: "db.post_view" },
  { endpoint: "/search_company", method: "POST", action: "db.search_company" }, 
  { endpoint: "/refine_yaml", method: "POST", action: "gpt.refine_yaml" }, 
  { endpoint: "/text_to_latex", method: "POST", action: "gpt.text_to_latex" }, 
  { endpoint: '/extension_fill_form', method: 'POST', action: 'gpt.extension_fill_form' },   
  { endpoint: "/extension_post_create", method: "POST", action: "gpt.extension_post_create" },
  { endpoint: "/extension_post_update", method: "POST", action: "db.extension_post_update" },
  { endpoint: "/extension_chat", method: "POST", action: "gpt.extension_chat" },
  { endpoint: "/extension_ask_question", method: "POST", action: "gpt.extension_ask_question" }, 
  { endpoint: "/edit", method: "POST", action: "gpt.edit" }
];

export { routes };

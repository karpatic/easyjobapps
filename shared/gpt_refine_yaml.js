// console.log("gptroutes.js: Loaded"); 
import { documentLayout } from './document_layout.js'
import { db } from './db.js'
import { getResumeCareer } from './gpt_db.js'
import { callChatGPT } from './gpt_call.js'
import { static_resource_endpoint } from './endpoints.js'
import { sanitizeYamlListItems } from './yaml_sanitizer.js'

 

const generatePrompt = (content) => {
  let {
    type,
    applicantText,
    resumeText,
    jobDescription,
    bio,
    career,
    templateContent,
    instructions, 
    error = false,
    invalidYAML = ''
  } = content;
 
  // Set up system and user messages for ChatGPT
  let system_message = {
    role: 'system',
    content: `
      You convert <ApplicantText> into YAML ${type}s using a Pandoc <LatexTemplate> to help inform you of the YAML structure.
      <ProcessingInstructions>
        The YAML must be valid and structured so that it may be used in a Pandoc YAML metadata block within an otherwise empty markdown (.md) file which will then be used to populate the <LatexTemplate>.
        1. The YAML must start and end with "---".
        2. It should be indented and formatted for direct use by Pandoc as metadata.
        3. Only return valid YAML frontmatter — no additional text or markdown. 
        4. Every item in list fields like jobs.items, awards, and tools must be a YAML string scalar.
        5. If any list item contains a colon ":" anywhere in the text, wrap the entire item in double quotes.
        6. Never emit list items as key-value mappings unless the schema explicitly asks for an object.
        7. Never output control or non-printing characters (for example: U+0088, \x88, or odd bullet glyphs).
        8. Never output standalone boolean/null tokens as list items (true/false/null/yes/no/on/off), especially inside jobs.items.
        9. jobs.items must be human-readable accomplishment statements, never placeholders or scalar literals.
        10. Colons are allowed only for YAML key-value syntax. Do not include ":" inside any generated value text (for example in jobs.items, summary, awards, tools, or other string values); rewrite phrasing to avoid in-value colons.
  
        Your output will be inserted into a markdown file and used in the following Pandoc command for PDF generation:
        cmd = ['pandoc', md_filename, '--template', <LatexTemplate>]
  
        Strictly return valid YAML format that Pandoc can process.
      </ProcessingInstructions>
      You begin once the user gives you their <FinalInstructions>.
      `,
  }

  let user_messageOne = {
    role: 'user',
    content: `Here is my ${type}: <ApplicantText>${applicantText}</ApplicantText>`,
  }

  let assistant_messageOne = {
    role: 'assistant',
    content: `Thank you for providing the ${type} applicant text.`,
  }

  // Send to ChatGPT for YAML generation
  let prompt = [system_message, user_messageOne, assistant_messageOne]

  if (!!resumeText) {
    let assistant_messageResume = {
      role: 'assistant',
      content: `Please provide the resume text.`,
    }
    let user_messageResume = {
      role: 'user',
      content: `<ResumeContent>${resumeText}</ResumeContent>`,
    }

    prompt.push(assistant_messageResume, user_messageResume)
  }

  let assistant_messageTwo = {
    role: 'assistant',
    content: `Please provide the job description.`,
  }

  let user_messageTwo = {
    role: 'user',
    content: `<JobDescription>${jobDescription}</JobDescription>`,
  }

  let assistant_messageThree = {
    role: 'assistant',
    content: `Got it. Now, please provide the applicant's bio.`,
  }

  let user_messageThree = {
    role: 'user',
    content: `<ApplicantsBio>${bio}</ApplicantsBio>`,
  }
  if (career) {
    system_message.content += '\n' + career.instruction
    user_messageThree.content += '\n<CareerHistory>' + JSON.stringify(career.facts) + '</CareerHistory>'
  }

  let assistant_messageFour = {
    role: 'assistant',
    content: `Thank you! Finally, please provide the Pandoc template.`,
  }

  let user_messageFour = {
    role: 'user',
    content: `<LatexTemplate>${templateContent}</LatexTemplate>`,
  }

  let assistant_messageFive = {
    role: 'assistant',
    content: `Fantastic, please provide the <FinalInstructions> for the YAML conversion to begin.`,
  }

  let user_messageFive = {
    role: 'user',
    content: `<FinalInstructions>
        - Do not confuse the job description as a part of the resume.
        - Use the job applicants <ResumeText> as a reference, customizing it for the <JobDescription>.
        - Retain the tone and writing style of the original <ResumeText>, and text where possible.
        ${instructions}</FinalInstructions>`,
  }

  // If there's an error, augment the prompt with error message and invalid YAML
  if (error) {
    system_message.content += `
      The previous YAML submission resulted in a Pandoc processing error.
      Error: ${error}
  
      Invalid YAML that caused the error:
      ${invalidYAML}
  
      Please review the above invalid YAML and the error message to fix the issue, and provide a corrected version that is valid for Pandoc processing.
      `
  }

  prompt.push(assistant_messageTwo, user_messageTwo, assistant_messageThree, user_messageThree, assistant_messageFour, user_messageFour, assistant_messageFive, user_messageFive)
 

  return prompt 
}

async function refine_yaml(body) {
  const { type, companyid, postid, user_id, editorData, oaikey, postData = {}, error = false, invalidYAML = '' } = body
  console.group('shared:gpt:refine_yaml:', type)

  // Retrieve content from the params
  const resObj = editorData?.resume
  const covObj = editorData?.coverletter

  // Retrieve content from the database
  const fromdb = await db.getContent(body)
  const { post, defaultBio } = fromdb 
  const jobDescription = postData?.text || post?.text || body.jobDescription || ''
  const career = type === 'resume' ? await getResumeCareer(user_id, {
    title: postData?.jobTitle || post?.jobTitle || '', text: jobDescription,
  }) : null
  const docObj = type === 'resume' ? resObj || (career && { template: 'Expanded', text: '' }) : covObj

  // Retrieve the template
  const domain = static_resource_endpoint()
  const templateContent = await documentLayout(type, docObj, domain)
  const instructions = docObj.tailorText || ''
  const applicantText = docObj.text
  const resumeText = type != 'coverletter' ? false : resObj?.text
  const bio = defaultBio || ''
  
  let content = {
    type,
    applicantText,
    resumeText,
    jobDescription,
    bio, 
    career,
    templateContent,
    instructions,
    error,
    invalidYAML 
  }

  let prompt = generatePrompt( content )

  const message = await callChatGPT(prompt, 'gpt-5.6-terra', 4096, false, true, user_id, oaikey, undefined, 'docs')
  if (typeof message !== 'string' || !message.trim()) {
    return {
      status: 'error',
      message: 'Error Calling ChatGPT',
      data: {
        type: 'noGptKey',
        error: 'Check the AI provider and model in Settings.',
      },
    }
  }

  let yamlHeader = message.trim() 
  if(yamlHeader){
    // Strip any extra formatting around the YAML returned by ChatGPTprefix = '```'
    let prefix = false
    prefix = 'yaml'
    if (yamlHeader.startsWith(prefix)) {
      yamlHeader = yamlHeader.slice(prefix.length).trim()
    }
    prefix = '```'
    if (yamlHeader.startsWith(prefix)) {
      yamlHeader = yamlHeader.slice(prefix.length).trim()
    }
    prefix = 'yaml'
    if (yamlHeader.startsWith(prefix)) {
      yamlHeader = yamlHeader.slice(prefix.length).trim()
    }

    let suffix = '```'
    if (yamlHeader.endsWith(suffix)) {
      yamlHeader = yamlHeader.slice(0, -suffix.length).trim()
    }

    yamlHeader = sanitizeYamlListItems(yamlHeader)
  }
  // console.log('Generated YAML:', yamlHeader);
  console.groupEnd()

  return {
    status: 'success',
    data: {
      type,
      company_id: companyid,
      post_id: postid,
      yamlContent: yamlHeader,
    },
  }
} 

export default refine_yaml

//  resumeText, instructions, templateContent, applicantTex, bio, postDescription: post.text,
// console.log('SHARED: GENERATE RESUME WITH:', { templateContent });
// let isBrowserContext = typeof window !== 'undefined';
// if (isBrowserContext) {
//   console.log('Running in a browser context');
//   console.log({
//     type,
//     resumeText,
//     resObj
//   })
// }
